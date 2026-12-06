import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { ErrorCode, type LoginRequest, type LoginResponse } from '@lubriflow/shared';
import { ConfigService } from '../config/config.service.js';
import { TenantDb } from '../db/tenant-db.js';
import { authSessions, refreshTokens, users } from '../db/schema/index.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthLookupRepository } from './auth-lookup.repository.js';
import { PasswordHasher } from './password-hasher.service.js';
import { RefreshTokenService } from './refresh-token.service.js';

export interface IssuedSession extends LoginResponse {
  refreshToken: string;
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
  ) {}

  async login(input: LoginRequest, ip: string | null): Promise<IssuedSession> {
    await this.assertNotThrottled(input.email, ip);
    const user = await this.lookup.findUserByEmail(input.email);

    let ok = false;
    if (user?.passwordHash) {
      ok =
        (await this.hasher.verify(user.passwordHash, input.password)) && user.status === 'active';
    } else {
      await this.hasher.verifyDummy(input.password);
    }

    await this.lookup.recordLoginAttempt(input.email, ip, ok);
    if (!user || !ok) throw invalidCredentials();

    return this.startSession(user.tenantId, user.id);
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
   * 401 UNAUTHENTICATED. Reuse of an already-used token revokes the whole session (revoked_at on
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

        if (found.usedAt) {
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
        // Conditional update makes concurrent use of the same token race-safe: only one wins.
        const claimed = await tx
          .update(refreshTokens)
          .set({ usedAt: new Date() })
          .where(and(eq(refreshTokens.id, found.tokenId), isNull(refreshTokens.usedAt)))
          .returning({ id: refreshTokens.id });
        if (claimed.length === 0) {
          await revoke();
          return { ok: false };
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
    });
    return {
      accessToken,
      expiresIn: this.accessTokens.expiresIn,
      refreshToken: outcome.refreshToken,
    };
  }

  /** Creates a user session plus its first refresh token and signs an access token. */
  private async startSession(tenantId: string, userId: string): Promise<IssuedSession> {
    const { sessionId, refreshToken } = await this.tenantDb.runInTenant(tenantId, async (tx) => {
      const [session] = await tx
        .insert(authSessions)
        .values({ tenantId, userId, kind: 'user' })
        .returning({ id: authSessions.id });
      const token = await this.refreshTokens.issue(tx, tenantId, session!.id);
      return { sessionId: session!.id, refreshToken: token };
    });
    const accessToken = await this.accessTokens.sign({
      sub: userId,
      tid: tenantId,
      sid: sessionId,
    });
    return { accessToken, expiresIn: this.accessTokens.expiresIn, refreshToken };
  }
}
