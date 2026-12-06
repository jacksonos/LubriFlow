import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { defer, mergeMap, type Observable } from 'rxjs';
import { ErrorCode, OPERATOR_ASSERTION_HEADER } from '@lubriflow/shared';
import { AccessTokenService } from '../auth/access-token.service.js';
import type { AuthenticatedRequest } from '../auth/current-user.decorator.js';
import { RequestContext } from '../db/request-context.js';
import { TenantDb } from '../db/tenant-db.js';
import { assertDeviceSessionActive } from './device-session.js';
import { REQUIRES_OPERATOR_KEY } from './requires-operator.decorator.js';

// Distinct from UNAUTHENTICATED so the web client does not refresh the access token and retry.
const unauthenticated = (message: string) =>
  new UnauthorizedException({ code: ErrorCode.OPERATOR_IDENTIFICATION_REQUIRED, message });

/**
 * Enforces @RequiresOperator. Registered AFTER RolesInterceptor so it runs inside the request's
 * tenant transaction: consuming the assertion commits or rolls back together with the action.
 */
@Injectable()
export class RequiresOperatorInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly db: TenantDb,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(REQUIRES_OPERATOR_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required) return next.handle();
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest & Request>();
    return defer(async () => {
      const user = req.user;
      if (user?.scope !== 'shared_device') {
        throw new ForbiddenException({
          code: ErrorCode.FORBIDDEN,
          message: 'Only available on a shared operator device',
        });
      }
      await assertDeviceSessionActive(this.db, user.sessionId);
      const header = req.headers[OPERATOR_ASSERTION_HEADER.toLowerCase()];
      const token = Array.isArray(header) ? undefined : header;
      if (!token) throw unauthenticated('Operator identification required');

      const state = RequestContext.get();
      const branchId = state?.branchId;
      if (!branchId) throw new Error('@RequiresOperator requires a @BranchScoped route');

      let claims;
      try {
        claims = await this.tokens.verifyOperatorAssertion(token);
      } catch {
        throw unauthenticated('Operator identification expired or already used');
      }
      if (
        claims.tid !== state.tenantId ||
        claims.sid !== user.sessionId ||
        claims.bid !== branchId
      ) {
        throw unauthenticated('Operator identification expired or already used');
      }

      // Atomic single use: only one concurrent request can flip consumed_at.
      const tx = this.db.current();
      const res = await tx.execute<{ user_id: string }>(
        sql`update operator_assertions set consumed_at = now()
          where jti = ${claims.jti} and consumed_at is null and expires_at > now()
          returning user_id`,
      );
      const operatorId = res.rows[0]?.user_id;
      if (!operatorId) throw unauthenticated('Operator identification expired or already used');

      const active = await tx.execute(
        sql`select 1 from users u
          where u.id = ${operatorId} and u.status = 'active'
            and exists (select 1 from user_roles r
              where r.user_id = u.id and r.branch_id = ${branchId} and r.role <> 'owner')`,
      );
      if (active.rows.length === 0) {
        throw unauthenticated('Operator identification expired or already used');
      }
      RequestContext.set({ operatorId });
    }).pipe(mergeMap(() => next.handle()));
  }
}
