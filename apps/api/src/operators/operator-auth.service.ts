import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { IdentifyResponse, OperatorListItem } from '@lubriflow/shared';
import { AccessTokenService } from '../auth/access-token.service.js';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { ConfigService } from '../config/config.service.js';
import { newId } from '../db/ids.js';
import { operatorAssertions } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';
import { assertDeviceSessionActive } from './device-session.js';

export const ASSERTION_TTL_SECONDS = 60;

/**
 * Outcome of an identification attempt. Failures are returned (not thrown) so the request's
 * tenant transaction commits and the failure counter / lock persist; the controller maps the
 * result to an HTTP status.
 */
export type IdentifyResult =
  | { kind: 'ok'; body: IdentifyResponse }
  | { kind: 'failed' }
  | { kind: 'locked'; retryAfterSeconds: number };

interface OperatorRow extends Record<string, unknown> {
  id: string;
  name: string;
  pin_hash: string | null;
  pin_failed_count: number;
  lock_seconds: number | null;
}

/** Operators of a branch: active users with a non-owner role there (owners hold no branch role). */
const OPERATOR_OF_BRANCH = (branchId: string) => sql`u.status = 'active'
  and exists (select 1 from user_roles r
    where r.user_id = u.id and r.branch_id = ${branchId} and r.role <> 'owner')`;

@Injectable()
export class OperatorAuthService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    private readonly hasher: PasswordHasher,
    private readonly tokens: AccessTokenService,
    private readonly config: ConfigService,
  ) {}

  /** Operators selectable on the device: operators of the branch that have a PIN set. */
  async list(branchId: string): Promise<OperatorListItem[]> {
    const res = await this.db.current().execute<{ id: string; name: string; locked: boolean }>(
      sql`select u.id, u.name, coalesce(u.pin_locked_until > now(), false) as locked
        from users u
        where u.pin_hash is not null and ${OPERATOR_OF_BRANCH(branchId)}
        order by u.name, u.id`,
    );
    return res.rows.map((r) => ({ id: r.id, name: r.name, locked: r.locked }));
  }

  async identify(
    ctx: { tenantId: string; branchId: string; deviceSessionId: string },
    userId: string,
    pin: string,
  ): Promise<IdentifyResult> {
    await assertDeviceSessionActive(this.db, ctx.deviceSessionId);
    const tx = this.db.current();
    // The row lock serializes concurrent attempts so the counter cannot be raced past the limit.
    const res = await tx.execute<OperatorRow>(
      sql`select u.id, u.name, u.pin_hash, u.pin_failed_count,
          case when u.pin_locked_until > now()
            then ceil(extract(epoch from (u.pin_locked_until - now())))::int end as lock_seconds
        from users u
        where u.id = ${userId} and ${OPERATOR_OF_BRANCH(ctx.branchId)}
        for update of u`,
    );
    const op = res.rows[0];
    if (!op || !op.pin_hash) return { kind: 'failed' };
    // Locked: reject without verifying, so a correct PIN is also refused during the lockout.
    if (op.lock_seconds) return { kind: 'locked', retryAfterSeconds: Math.max(1, op.lock_seconds) };

    if (!(await this.hasher.verify(op.pin_hash, pin))) {
      const failures = op.pin_failed_count + 1;
      if (failures >= this.config.get('OPERATOR_PIN_MAX_FAILURES')) {
        const minutes = this.config.get('OPERATOR_PIN_LOCK_MINUTES');
        await tx.execute(
          sql`update users set pin_failed_count = 0,
              pin_locked_until = now() + make_interval(mins => ${minutes}), updated_at = now()
            where id = ${userId}`,
        );
      } else {
        await tx.execute(
          sql`update users set pin_failed_count = ${failures}, updated_at = now()
            where id = ${userId}`,
        );
      }
      return { kind: 'failed' };
    }

    if (op.pin_failed_count !== 0) {
      await tx.execute(
        sql`update users set pin_failed_count = 0, updated_at = now() where id = ${userId}`,
      );
    }
    const jti = newId();
    await tx.insert(operatorAssertions).values({
      jti,
      tenantId: ctx.tenantId,
      userId,
      deviceSessionId: ctx.deviceSessionId,
      expiresAt: sql`now() + make_interval(secs => ${ASSERTION_TTL_SECONDS})`,
    });
    const assertion = await this.tokens.signOperatorAssertion({
      jti,
      sub: userId,
      tid: ctx.tenantId,
      sid: ctx.deviceSessionId,
      bid: ctx.branchId,
      ttlSeconds: ASSERTION_TTL_SECONDS,
    });
    return {
      kind: 'ok',
      body: {
        assertion,
        expiresIn: ASSERTION_TTL_SECONDS,
        operator: { id: op.id, name: op.name },
      },
    };
  }
}
