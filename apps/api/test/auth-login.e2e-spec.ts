import type { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, loginResponseSchema } from '@lubriflow/shared';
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

const PASSWORD = 'correct horse battery';
// Unique per run: failures persist in login_attempts and count toward the email throttle.
const unknownEmail = `nobody-${Date.now()}@example.com`;
const rnd = () => Math.floor(Math.random() * 250);

describe('POST /api/v1/auth/login', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  const tenants: string[] = [];
  let tenantId: string;
  let userId: string;
  let email: string;
  let inactiveEmail: string;

  const login = (body: unknown) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      // Random client IP per request so the per-IP throttle (persisted in the DB across runs)
      // never interferes with these tests; see auth-throttle.e2e-spec.ts for throttling.
      .set('X-Forwarded-For', `10.9.${rnd()}.${rnd()}`)
      .send(body as object);

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    const hash = await app.get(PasswordHasher).hash(PASSWORD);
    tenantId = await createTenant(migrator);
    tenants.push(tenantId);
    userId = await createUser(migrator, tenantId);
    const inactiveId = await createUser(migrator, tenantId);
    await assignRole(migrator, tenantId, userId, 'owner');
    await inTx(migrator, tenantId, async (c) => {
      await c.query('update users set password_hash = $1 where tenant_id = $2', [hash, tenantId]);
      await c.query("update users set status = 'inactive' where id = $1", [inactiveId]);
    });
    const rows = await inTx(migrator, tenantId, (c) =>
      c.query<{ id: string; email: string }>('select id, email from users where tenant_id = $1', [
        tenantId,
      ]),
    );
    email = rows.rows.find((r) => r.id === userId)!.email;
    inactiveEmail = rows.rows.find((r) => r.id === inactiveId)!.email;
    // Fresh emails per run already; clear history from earlier runs anyway.
    await migrator.query('delete from login_attempts where email = any($1)', [
      [email, inactiveEmail],
    ]);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  it('logs in with valid credentials', async () => {
    const res = await login({ email: email.toUpperCase(), password: PASSWORD }).expect(200);
    const body = loginResponseSchema.parse(res.body);
    expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'expiresIn']);

    const claims = decodeJwt(body.accessToken);
    expect(claims.sub).toBe(userId);
    expect(claims.tid).toBe(tenantId);
    expect(typeof claims.sid).toBe('string');
    expect(claims.exp! - claims.iat!).toBeLessThanOrEqual(900);

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
      c.startsWith('lf_refresh='),
    )!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/Max-Age=2592000/);

    // Only the SHA-256 hash is stored, never the cookie value.
    const token = decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!);
    expect(JSON.stringify(res.body)).not.toContain(token);
    const rows = await inTx(migrator, tenantId, (c) =>
      c.query<{ token_hash: string; session_id: string }>(
        'select token_hash, session_id from refresh_tokens where tenant_id = $1',
        [tenantId],
      ),
    );
    const hashes = rows.rows.map((r) => r.token_hash);
    expect(hashes).toContain(RefreshTokenService.hash(token));
    expect(hashes).not.toContain(token);
    expect(rows.rows.some((r) => r.session_id === claims.sid)).toBe(true);
  });

  it('gives an identical generic error for unknown email and wrong password', async () => {
    const unknown = await login({ email: unknownEmail, password: PASSWORD }).expect(401);
    const wrong = await login({ email, password: 'wrong password!' }).expect(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(apiErrorSchema.parse(wrong.body).code).toBe('INVALID_CREDENTIALS');
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('rejects a deactivated user with the same generic error', async () => {
    const res = await login({ email: inactiveEmail, password: PASSWORD }).expect(401);
    const unknown = await login({ email: unknownEmail, password: PASSWORD }).expect(401);
    expect(res.body).toEqual(unknown.body);
  });

  it('returns the shared error shape for a malformed body', async () => {
    const res = await login({ email: 'not-an-email' }).expect(400);
    const err = apiErrorSchema.parse(res.body);
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.statusCode).toBe(400);
    expect(err.details).toBeDefined();
  });

  it('never leaks password hashes in responses', async () => {
    const ok = await login({ email, password: PASSWORD });
    const bad = await login({ email, password: 'nope nope nope' });
    for (const res of [ok, bad])
      expect(JSON.stringify(res.body)).not.toMatch(/argon2|password_hash|passwordHash/);
  });

  it('records attempts in login_attempts', async () => {
    const tracked = `tracked-${Date.now()}@example.com`;
    await login({ email: tracked, password: 'x' }).expect(401);
    const r = await migrator.query('select succeeded from login_attempts where email = $1', [
      tracked,
    ]);
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows[0].succeeded).toBe(false);
  });
});
