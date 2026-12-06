import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { ErrorCode, type LoginRequest, type LoginResponse } from '@lubriflow/shared';
import { AccessService } from '../access/access.service.js';
import { ConfigService } from '../config/config.service.js';
import { TenantDb } from '../db/tenant-db.js';
import { authSessions, refreshTokens, users } from '../db/schema/index.js';
import type { Database } from '../db/tokens.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthLookupRepository, type AuthUserRow } from './auth-lookup.repository.js';
import type { AuthUser } from './current-user.decorator.js';
import { PasswordHasher } from './password-hasher.service.js';
import { RefreshTokenService } from './refresh-token.service.js';

export interface IssuedSession extends LoginResponse {
  refreshToken: string;
}

export interface IssuedSharedDeviceSession extends IssuedSession {
  branchId: string;
}

const invalidCredentials = () =>
  new UnauthorizedException({
    code: ErrorCode.INVALID_CREDENTIALS,
    message: 'Invalid email or password',
  });

const refreshRejected = () =>
  new UnauthorizedException({
    code: ErrorCode.UNAUTHENTICATED,
    message: 'Invalid or expired refresh token',
  });

@Injectable()
export class AuthService {
  constructor(
    private readonly lookup: AuthLookupRepository,
    private readonly hasher: PasswordHasher,
    private readonly accessTokens: AccessTokenService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly tenantDb: TenantDb,
    private readonly config: ConfigService,
    private readonly access: AccessService,
  ) {}

  async login(input: LoginRequest, ip: string | null): Promise<IssuedSession> {
    const user = await this.verifyCredentials(input, ip);
    const { sessionId, refreshToken } = await this.tenantDb.runInTenant(user.tenantId, (tx) =>
      this.createSession(tx, user.tenantId, user.id, 'user', null),
    );
    return this.signIssued(user.tenantId, user.id, sessionId, 'user', null, refreshToken);
  }

  /**
   * Switches the device into shared operator mode. Runs in the request's tenant transaction:
   * creates a NEW shared_device session pinned to the working branch (owned by the enabling
   * user) and revokes the caller's current user session, so the tablet only holds the device one.
   */
  async enableSharedDevice(user: AuthUser, branchId: string): Promise<IssuedSharedDeviceSession> {
    const tx = this.tenantDb.current();
    const { sessionId, refreshToken } = await this.createSession(
      tx,
      user.tenantId,
      user.userId,
      'shared_device',
      branchId,
    );
    await this.revokeSession(tx, user.sessionId);
    const issued = await this.signIssued(
      user.tenantId,
      user.userId,
      sessionId,
      'shared_device',
      branchId,
      refreshToken,
    );
    return { ...issued, branchId };
  }

  /**
   * Leaves shared operator mode. Requires the credentials of an owner/admin of the device's
   * branch (owner is tenant-wide); same throttling as login. On any rejection nothing changes
   * (the request transaction rolls back) and the device stays in shared mode. On success the
   * device session is revoked and a normal user session is created for the verifying user.
   */
  async exitSharedDevice(
    device: AuthUser,
    input: LoginRequest,
    ip: string | null,
  ): Promise<IssuedSession> {
    if (device.scope !== 'shared_device' || !device.branchId) {
      throw new ForbiddenException({
        code: ErrorCode.FORBIDDEN,
        message: 'Not in shared operator mode',
      });
    }
    const branchId = device.branchId;
    // Lacking admin rights (or belonging to another tenant) is indistinguishable from a wrong
    // password and counts as a failed attempt, so a device holder cannot confirm guessed passwords.
    const verified = await this.verifyCredentials(input, ip, async (candidate) => {
      if (candidate.tenantId !== device.tenantId) return false;
      const role = await this.access.getEffectiveRole(candidate.id, branchId);
      return role === 'owner' || role === 'admin';
    });
    const tx = this.tenantDb.current();
    await this.revokeSession(tx, device.sessionId);
    const { sessionId, refreshToken } = await this.createSession(
      tx,
      verified.tenantId,
      verified.id,
      'user',
      null,
    );
    return this.signIssued(verified.tenantId, verified.id, sessionId, 'user', null, refreshToken);
  }

  /** Throttle check + password verification + active check; records the attempt. */
  private async verifyCredentials(
    input: LoginRequest,
    ip: string | null,
    authorize?: (user: AuthUserRow) => Promise<boolean>,
  ): Promise<AuthUserRow> {
    await this.assertNotThrottled(input.email, ip);
    const user = await this.lookup.findUserByEmail(input.email);

    let ok = false;
    if (user?.passwordHash) {
      ok =
        (await this.hasher.verify(user.passwordHash, input.password)) && user.status === 'active';
      if (ok && authorize) ok = await authorize(user);
    } else {
      await this.hasher.verifyDummy(input.password);
    }

    await this.lookup.recordLoginAttempt(input.email, ip, ok);
    if (!user || !ok) throw invalidCredentials();

    return user;
  }

  /**
   * Login throttling over a sliding window of failed attempts, per normalized email and per IP.
   * "More than 5 failed attempts ... rejected" is implemented as: once an email has 5 failures in
   * the window, the 6th and later attempts are rejected (same rule for the IP limit).
   * - A throttled attempt neither verifies the password nor is recorded, so rejected requests do
   *   not extend the lockout; it ends when the oldest counted failure ages out (Retry-After).
   * - Successful logins do not reset the counters; failures simply age out.
   * TODO: prune old login_attempts rows in a future scheduled job (out of scope here).
   */
  private async assertNotThrottled(email: string, ip: string | null): Promise<void> {
    const windowMinutes = this.config.get('LOGIN_THROTTLE_WINDOW_MINUTES');
    const checks: Array<['email' | 'ip', string, number]> = [
      ['email', email, this.config.get('LOGIN_MAX_FAILURES_PER_EMAIL')],
    ];
    if (ip) checks.push(['ip', ip, this.config.get('LOGIN_MAX_FAILURES_PER_IP')]);

    let retryAfterSeconds = 0;
    for (const [column, value, limit] of checks) {
      const r = await this.lookup.countRecentFailures(column, value, windowMinutes);
      if (r.count >= limit) retryAfterSeconds = Math.max(retryAfterSeconds, r.retryAfterSeconds);
    }
    if (retryAfterSeconds > 0) {
      throw new HttpException(
        {
          code: ErrorCode.RATE_LIMITED,
          message: 'Too many failed login attempts. Try again later.',
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /**
   * Rotates a refresh token (single use). Returns a new access token and refresh token, or throws
   * 401 UNAUTHENTICATED. Reuse of an already-used token within REFRESH_REUSE_GRACE_SECONDS is accepted (a new pair is
   * issued for the same session); older reuse revokes the whole session (revoked_at on
   * the session invalidates every token, since lookups check session revocation).
   */
  async refresh(rawToken: string): Promise<IssuedSession> {
    const found = await this.lookup.findRefreshToken(RefreshTokenService.hash(rawToken));
    if (!found || found.sessionRevokedAt || found.expiresAt.getTime() <= Date.now()) {
      throw refreshRejected();
    }

    type Outcome = { ok: true; refreshToken: string } | { ok: false };
    // Never throw inside the transaction for rejection paths: the revocation must commit.
    const outcome = await this.tenantDb.runInTenant(
      found.tenantId,
      async (tx): Promise<Outcome> => {
        const revoke = () =>
          tx
            .update(authSessions)
            .set({ revokedAt: new Date() })
            .where(and(eq(authSessions.id, found.sessionId), isNull(authSessions.revokedAt)));

        const graceMs = this.config.get('REFRESH_REUSE_GRACE_SECONDS') * 1000;
        const withinGrace = (usedAt: Date) => Date.now() - usedAt.getTime() <= graceMs;

        // Already used: a reuse inside the grace window (e.g. two tabs refreshing at once) is
        // accepted; an older reuse is treated as theft and revokes the session.
        if (found.usedAt && !withinGrace(found.usedAt)) {
          await revoke();
          return { ok: false };
        }
        const [user] = await tx
          .select({ status: users.status })
          .from(users)
          .where(eq(users.id, found.userId));
        if (user?.status !== 'active') {
          await revoke();
          return { ok: false };
        }
        if (!found.usedAt) {
          // Conditional update makes concurrent first use race-safe: only one claims it.
          const claimed = await tx
            .update(refreshTokens)
            .set({ usedAt: new Date() })
            .where(and(eq(refreshTokens.id, found.tokenId), isNull(refreshTokens.usedAt)))
            .returning({ id: refreshTokens.id });
          if (claimed.length === 0) {
            // Lost the race: apply the same grace rule to the winner's used_at.
            const [row] = await tx
              .select({ usedAt: refreshTokens.usedAt })
              .from(refreshTokens)
              .where(eq(refreshTokens.id, found.tokenId));
            if (!row?.usedAt || !withinGrace(row.usedAt)) {
              await revoke();
              return { ok: false };
            }
          }
        }
        const refreshToken = await this.refreshTokens.issue(tx, found.tenantId, found.sessionId);
        await tx
          .update(authSessions)
          .set({ lastUsedAt: new Date() })
          .where(eq(authSessions.id, found.sessionId));
        return { ok: true, refreshToken };
      },
    );
    if (!outcome.ok) throw refreshRejected();

    const accessToken = await this.accessTokens.sign({
      sub: found.userId,
      tid: found.tenantId,
      sid: found.sessionId,
      scope: found.sessionKind,
      ...(found.sessionKind === 'shared_device' && found.sessionBranchId
        ? { bid: found.sessionBranchId }
        : {}),
    });
    return {
      accessToken,
      expiresIn: this.accessTokens.expiresIn,
      refreshToken: outcome.refreshToken,
    };
  }

  private async revokeSession(tx: Database, sessionId: string): Promise<void> {
    await tx
      .update(authSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(authSessions.id, sessionId), isNull(authSessions.revokedAt)));
  }

  /** Inserts a session plus its first refresh token inside the given tenant transaction. */
  private async createSession(
    tx: Database,
    tenantId: string,
    userId: string,
    kind: 'user' | 'shared_device',
    branchId: string | null,
  ): Promise<{ sessionId: string; refreshToken: string }> {
    const [session] = await tx
      .insert(authSessions)
      .values({ tenantId, userId, kind, branchId })
      .returning({ id: authSessions.id });
    const refreshToken = await this.refreshTokens.issue(tx, tenantId, session!.id);
    return { sessionId: session!.id, refreshToken };
  }

  private async signIssued(
    tenantId: string,
    userId: string,
    sessionId: string,
    scope: 'user' | 'shared_device',
    branchId: string | null,
    refreshToken: string,
  ): Promise<IssuedSession> {
    const accessToken = await this.accessTokens.sign({
      sub: userId,
      tid: tenantId,
      sid: sessionId,
      scope,
      ...(scope === 'shared_device' && branchId ? { bid: branchId } : {}),
    });
    return { accessToken, expiresIn: this.accessTokens.expiresIn, refreshToken };
  }
}
