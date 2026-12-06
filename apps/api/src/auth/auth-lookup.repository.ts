import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { newId } from '../db/ids.js';
import { PG_POOL } from '../db/tokens.js';

export interface RefreshLookupRow {
  tokenId: string;
  sessionId: string;
  tenantId: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
  sessionRevokedAt: Date | null;
  sessionKind: 'user' | 'shared_device';
  sessionBranchId: string | null;
}

export interface AuthUserRow {
  id: string;
  tenantId: string;
  passwordHash: string | null;
  status: 'active' | 'inactive';
}

/**
 * The ONLY place besides TenantDb allowed to use the privileged PG_POOL. It runs
 * pre-tenant queries (the SECURITY DEFINER function auth_lookup_user, and the
 * non-tenant login_attempts table) before any tenant context exists. Do not add
 * tenant-data queries here. Also hosts auth_lookup_refresh.
 */
@Injectable()
export class AuthLookupRepository {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async findUserByEmail(email: string): Promise<AuthUserRow | null> {
    const r = await this.pool.query<{
      id: string;
      tenant_id: string;
      password_hash: string | null;
      status: 'active' | 'inactive';
    }>('select id, tenant_id, password_hash, status from auth_lookup_user($1)', [email]);
    const row = r.rows[0];
    return row
      ? { id: row.id, tenantId: row.tenant_id, passwordHash: row.password_hash, status: row.status }
      : null;
  }

  /** Finds a refresh token by its SHA-256 hash (SECURITY DEFINER function, no tenant context). */
  async findRefreshToken(tokenHash: string): Promise<RefreshLookupRow | null> {
    const r = await this.pool.query<{
      token_id: string;
      session_id: string;
      tenant_id: string;
      user_id: string;
      expires_at: Date;
      used_at: Date | null;
      session_revoked_at: Date | null;
      session_kind: 'user' | 'shared_device';
      session_branch_id: string | null;
    }>('select * from auth_lookup_refresh($1)', [tokenHash]);
    const row = r.rows[0];
    return row
      ? {
          tokenId: row.token_id,
          sessionId: row.session_id,
          tenantId: row.tenant_id,
          userId: row.user_id,
          expiresAt: row.expires_at,
          usedAt: row.used_at,
          sessionRevokedAt: row.session_revoked_at,
          sessionKind: row.session_kind,
          sessionBranchId: row.session_branch_id,
        }
      : null;
  }

  async recordLoginAttempt(email: string, ip: string | null, succeeded: boolean): Promise<void> {
    await this.pool.query(
      'insert into login_attempts (id, email, ip, succeeded) values ($1, $2, $3, $4)',
      [newId(), email, ip, succeeded],
    );
  }

  /**
   * Failed attempts inside the window for one key (email or ip), plus the seconds until the oldest
   * of them leaves the window. Uses the database clock so both sides agree.
   */
  async countRecentFailures(
    column: 'email' | 'ip',
    value: string,
    windowMinutes: number,
  ): Promise<{ count: number; retryAfterSeconds: number }> {
    // column is a closed union, never user input.
    const r = await this.pool.query<{ count: string; retry: string | null }>(
      `select count(*)::text as count,
              ceil(extract(epoch from (min(attempted_at) + make_interval(mins => $2) - now())))::text as retry
         from login_attempts
        where ${column} = $1 and succeeded = false
          and attempted_at > now() - make_interval(mins => $2)`,
      [value, windowMinutes],
    );
    const row = r.rows[0]!;
    return { count: Number(row.count), retryAfterSeconds: Math.max(1, Number(row.retry ?? 0)) };
  }
}
