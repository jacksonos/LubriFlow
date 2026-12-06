import type { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, refreshResponseSchema } from '@lubriflow/shared';
import { createApp } from '../src/app.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { RefreshTokenService } from '../src/auth/refresh-token.service.js';
import {
  assignRole,
  cleanupAll,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

const GRACE = 20;
const PASSWORD = 'correct horse battery';
const rnd = () => Math.floor(Math.random() * 250);
const cookieValue = (res: request.Response): string => {
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) =>
    x.startsWith('lf_refresh='),
  )!;
  return decodeURIComponent(c.split(';')[0]!.split('=')[1]!);
};

describe('POST /api/v1/auth/refresh', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  const tenants: string[] = [];
  let tenantId: string;
  let hash: string;

  const http = () => request(app.getHttpServer());

  /** Creates a fresh user (own session lineage) and logs in. */
  async function newUserLogin() {
    const userId = await createUser(migrator, tenantId);
    await assignRole(migrator, tenantId, userId, 'owner');
    await inTx(migrator, tenantId, (c) =>
      c.query('update users set password_hash = $1 where id = $2', [hash, userId]),
    );
    const { rows } = await inTx(migrator, tenantId, (c) =>
      c.query<{ email: string }>('select email from users where id = $1', [userId]),
    );
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', `10.8.${rnd()}.${rnd()}`)
      .send({ email: rows[0]!.email, password: PASSWORD })
      .expect(200);
    return { userId, cookie: cookieValue(res), accessToken: res.body.accessToken as string };
  }

  const refresh = (cookie?: string, withHeader = true) => {
    let r = http().post('/api/v1/auth/refresh');
    if (withHeader) r = r.set('X-Requested-With', 'fetch');
    if (cookie) r = r.set('Cookie', `lf_refresh=${encodeURIComponent(cookie)}`);
    return r;
  };

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    process.env.REFRESH_REUSE_GRACE_SECONDS = String(GRACE);
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    hash = await app.get(PasswordHasher).hash(PASSWORD);
    tenantId = await createTenant(migrator);
    tenants.push(tenantId);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    delete process.env.REFRESH_REUSE_GRACE_SECONDS;
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  it('Successful refresh', async () => {
    const { userId, cookie } = await newUserLogin();
    const res = await refresh(cookie).expect(200);
    const body = refreshResponseSchema.parse(res.body);
    const claims = decodeJwt(body.accessToken);
    expect(claims.sub).toBe(userId);
    expect(claims.tid).toBe(tenantId);
    expect(claims.scope).toBe('user');
    const next = cookieValue(res);
    expect(next).not.toBe(cookie);
    const setCookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);

    // New access token works on a protected route (authenticated; route itself is absent).
    const protectedRes = await http()
      .get('/api/v1/does-not-exist')
      .set('Authorization', `Bearer ${body.accessToken}`);
    expect(protectedRes.status).toBe(404);
    // The new cookie can be rotated again.
    await refresh(next).expect(200);
  });

  it('Refresh token reuse revokes the session', async () => {
    const { cookie } = await newUserLogin();
    const first = await refresh(cookie).expect(200);
    const newest = cookieValue(first);
    await inTx(migrator, tenantId, (c) =>
      c.query(
        "update refresh_tokens set used_at = now() - interval '1 minute' where token_hash = $1",
        [RefreshTokenService.hash(cookie)],
      ),
    );

    const reuse = await refresh(cookie).expect(401);
    expect(apiErrorSchema.parse(reuse.body).code).toBe('UNAUTHENTICATED');
    expect((reuse.headers['set-cookie'] as unknown as string[])[0]).toMatch(
      /^lf_refresh=;.*(Expires=Thu, 01 Jan 1970|Max-Age=0)/i,
    );

    // Even the newest token is dead now.
    await refresh(newest).expect(401);
    const rows = await inTx(migrator, tenantId, (c) =>
      c.query(
        'select revoked_at from auth_sessions where id = (select session_id from refresh_tokens where token_hash = $1)',
        [RefreshTokenService.hash(newest)],
      ),
    );
    expect(rows.rows[0].revoked_at).not.toBeNull();
  });

  it('rejects a missing X-Requested-With header with 401', async () => {
    const { cookie } = await newUserLogin();
    const res = await refresh(cookie, false).expect(401);
    expect(apiErrorSchema.parse(res.body).code).toBe('UNAUTHENTICATED');
    // Token was not consumed.
    await refresh(cookie).expect(200);
  });

  it('rejects a missing cookie with 401', async () => {
    const res = await refresh().expect(401);
    expect(apiErrorSchema.parse(res.body).code).toBe('UNAUTHENTICATED');
  });

  it('rejects an unknown token with 401', async () => {
    await refresh('not-a-real-token').expect(401);
  });

  it('rejects an expired token with 401', async () => {
    const { cookie } = await newUserLogin();
    await inTx(migrator, tenantId, (c) =>
      c.query(
        "update refresh_tokens set expires_at = now() - interval '1 minute' where token_hash = $1",
        [RefreshTokenService.hash(cookie)],
      ),
    );
    await refresh(cookie).expect(401);
  });

  const sessionRevoked = async (cookie: string) => {
    const rows = await inTx(migrator, tenantId, (c) =>
      c.query(
        'select revoked_at from auth_sessions where id = (select session_id from refresh_tokens where token_hash = $1)',
        [RefreshTokenService.hash(cookie)],
      ),
    );
    return rows.rows[0].revoked_at !== null;
  };

  it('accepts two concurrent refreshes with the same token and keeps the session', async () => {
    const { cookie } = await newUserLogin();
    const results = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await sessionRevoked(cookie)).toBe(false);
    await refresh(cookieValue(results[0]!)).expect(200);
  });

  it('reuse within grace window is accepted', async () => {
    const { cookie } = await newUserLogin();
    const first = await refresh(cookie).expect(200);
    const second = await refresh(cookie).expect(200);
    expect(cookieValue(second)).not.toBe(cookieValue(first));
    expect(await sessionRevoked(cookie)).toBe(false);
  });

  it('reuse after grace window revokes the session', async () => {
    const { cookie } = await newUserLogin();
    const first = await refresh(cookie).expect(200);
    await inTx(migrator, tenantId, (c) =>
      c.query(
        "update refresh_tokens set used_at = now() - interval '1 minute' where token_hash = $1",
        [RefreshTokenService.hash(cookie)],
      ),
    );
    await refresh(cookie).expect(401);
    expect(await sessionRevoked(cookie)).toBe(true);
    await refresh(cookieValue(first)).expect(401);
  });

  it('does not let a deactivated user refresh, and revokes the session', async () => {
    const { userId, cookie } = await newUserLogin();
    await inTx(migrator, tenantId, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [userId]),
    );
    await refresh(cookie).expect(401);
    const rows = await inTx(migrator, tenantId, (c) =>
      c.query('select revoked_at from auth_sessions where user_id = $1', [userId]),
    );
    expect(rows.rows[0].revoked_at).not.toBeNull();
  });

  const backdateUsedAt = (cookie: string, seconds: number) =>
    inTx(migrator, tenantId, (c) =>
      c.query(
        'update refresh_tokens set used_at = now() - make_interval(secs => $2) where token_hash = $1',
        [RefreshTokenService.hash(cookie), seconds],
      ),
    );

  it('rejects a just-used token replayed in the grace window after the user was deactivated', async () => {
    const { userId, cookie } = await newUserLogin();
    await refresh(cookie).expect(200);
    await inTx(migrator, tenantId, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [userId]),
    );
    await refresh(cookie).expect(401);
    expect(await sessionRevoked(cookie)).toBe(true);
  });

  it('rejects a just-used token replayed in the grace window after the session was revoked', async () => {
    const { cookie, accessToken } = await newUserLogin();
    await refresh(cookie).expect(200);
    await http()
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    await refresh(cookie).expect(401);
    expect(await sessionRevoked(cookie)).toBe(true);
  });

  it('honours the grace bound: grace-2s is accepted, grace+2s revokes the session', async () => {
    const inside = await newUserLogin();
    await refresh(inside.cookie).expect(200);
    await backdateUsedAt(inside.cookie, GRACE - 2);
    await refresh(inside.cookie).expect(200);
    expect(await sessionRevoked(inside.cookie)).toBe(false);

    const outside = await newUserLogin();
    await refresh(outside.cookie).expect(200);
    await backdateUsedAt(outside.cookie, GRACE + 2);
    await refresh(outside.cookie).expect(401);
    expect(await sessionRevoked(outside.cookie)).toBe(true);
  });
});
