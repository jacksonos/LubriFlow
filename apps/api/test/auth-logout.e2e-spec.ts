import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { logoutResponseSchema } from '@lubriflow/shared';
import { createApp } from '../src/app.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { SessionService } from '../src/auth/session.service.js';
import { TenantDb } from '../src/db/tenant-db.js';
import {
  assignRole,
  cleanupAll,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

const PASSWORD = 'correct horse battery';
const rnd = () => Math.floor(Math.random() * 250);
const cookieValue = (res: request.Response): string => {
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) =>
    x.startsWith('lf_refresh='),
  )!;
  return decodeURIComponent(c.split(';')[0]!.split('=')[1]!);
};

describe('POST /api/v1/auth/logout and session revocation', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  const tenants: string[] = [];
  let tenantId: string;
  let hash: string;

  const http = () => request(app.getHttpServer());

  async function newUser() {
    const userId = await createUser(migrator, tenantId);
    await assignRole(migrator, tenantId, userId, 'owner');
    await inTx(migrator, tenantId, (c) =>
      c.query('update users set password_hash = $1 where id = $2', [hash, userId]),
    );
    const { rows } = await inTx(migrator, tenantId, (c) =>
      c.query<{ email: string }>('select email from users where id = $1', [userId]),
    );
    return { userId, email: rows[0]!.email };
  }

  const login = async (email: string) => {
    const res = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', `10.9.${rnd()}.${rnd()}`)
      .send({ email, password: PASSWORD })
      .expect(200);
    return { cookie: cookieValue(res), accessToken: res.body.accessToken as string };
  };

  const refresh = (cookie: string) =>
    http()
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', `lf_refresh=${encodeURIComponent(cookie)}`);

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    hash = await app.get(PasswordHasher).hash(PASSWORD);
    tenantId = await createTenant(migrator);
    tenants.push(tenantId);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  it('Refresh after logout fails', async () => {
    const { email } = await newUser();
    const { cookie, accessToken } = await login(email);
    const res = await http()
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(logoutResponseSchema.parse(res.body)).toEqual({ ok: true });
    await refresh(cookie).expect(401);
    // Idempotent: the (now revoked) session can still log out.
    await http()
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
  });

  it('Logout clears the refresh cookie', async () => {
    const { email } = await newUser();
    const { accessToken } = await login(email);
    const res = await http()
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const setCookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(setCookie).toMatch(/^lf_refresh=;/);
    expect(setCookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(setCookie).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  });

  it('Logout without a token is 401', async () => {
    await http().post('/api/v1/auth/logout').expect(401);
  });

  it('Deactivated user loses sessions', async () => {
    const { userId, email } = await newUser();
    const a = await login(email);
    const b = await login(email);
    await inTx(migrator, tenantId, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [userId]),
    );
    const revoked = await app
      .get(TenantDb)
      .runInTenant(tenantId, () => app.get(SessionService).revokeAllForUser(userId));
    expect(revoked).toBe(2);
    await refresh(a.cookie).expect(401);
    await refresh(b.cookie).expect(401);
  });
});
