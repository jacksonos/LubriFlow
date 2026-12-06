import type { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRANCH_ID_HEADER, apiErrorSchema, sharedDeviceResponseSchema } from '@lubriflow/shared';
import { createApp } from '../src/app.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import {
  assignRole,
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

const PASSWORD = 'correct horse battery';
const rnd = () => crypto.getRandomValues(new Uint8Array(1))[0]!;
const cookieValue = (res: request.Response): string => {
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) =>
    x.startsWith('lf_refresh='),
  )!;
  return decodeURIComponent(c.split(';')[0]!.split('=')[1]!);
};

describe('shared device mode', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  const tenants: string[] = [];
  let tenantId: string;
  let branchA: string;
  let branchB: string;
  let hash: string;

  const http = () => request(app.getHttpServer());
  const ip = () => `10.9.${rnd()}.${rnd()}`;

  async function newUser(role: string, branchId?: string) {
    const userId = await createUser(migrator, tenantId);
    await assignRole(migrator, tenantId, userId, role, branchId);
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
      .set('X-Forwarded-For', ip())
      .send({ email, password: PASSWORD })
      .expect(200);
    return { cookie: cookieValue(res), accessToken: res.body.accessToken as string };
  };

  const enable = (accessToken: string, branchId = branchA) =>
    http()
      .post('/api/v1/auth/shared-device')
      .set('Authorization', `Bearer ${accessToken}`)
      .set(BRANCH_ID_HEADER, branchId);

  const exit = (accessToken: string, body: object) =>
    http()
      .post('/api/v1/auth/shared-device/exit')
      .set('X-Forwarded-For', ip())
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const refresh = (cookie: string) =>
    http()
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', `lf_refresh=${encodeURIComponent(cookie)}`);

  /** Admin of branch A with an active device session. */
  async function deviceFor(role: 'admin' | 'owner' = 'admin') {
    const admin = await newUser(role, role === 'owner' ? undefined : branchA);
    const l = await login(admin.email);
    const res = await enable(l.accessToken).expect(200);
    return {
      admin,
      userCookie: l.cookie,
      userToken: l.accessToken,
      token: res.body.accessToken as string,
      cookie: cookieValue(res),
      body: res.body,
    };
  }

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    hash = await app.get(PasswordHasher).hash(PASSWORD);
    tenantId = await createTenant(migrator);
    tenants.push(tenantId);
    branchA = await createBranch(migrator, tenantId, { name: 'A' });
    branchB = await createBranch(migrator, tenantId, { name: 'B' });
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  it('login tokens carry scope user', async () => {
    const u = await newUser('admin', branchA);
    const { accessToken } = await login(u.email);
    expect(decodeJwt(accessToken).scope).toBe('user');
    expect(decodeJwt(accessToken).bid).toBeUndefined();
  });

  describe('Enabling shared mode', () => {
    it('issues a device token restricted to allowed routes', async () => {
      const d = await deviceFor();
      const parsed = sharedDeviceResponseSchema.parse(d.body);
      expect(parsed.branchId).toBe(branchA);
      const claims = decodeJwt(d.token);
      expect(claims.scope).toBe('shared_device');
      expect(claims.bid).toBe(branchA);
      expect(claims.sub).toBe(d.admin.userId);

      for (const path of ['/api/v1/users', '/api/v1/branches', '/api/v1/me']) {
        const res = await http()
          .get(path)
          .set('Authorization', `Bearer ${d.token}`)
          .set(BRANCH_ID_HEADER, branchA)
          .expect(403);
        const err = apiErrorSchema.parse(res.body);
        expect(err.code).toBe('FORBIDDEN');
        expect(err.message).toBe('Not allowed in shared operator mode');
      }
      await http()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${d.token}`)
        .expect(403);
      // Cannot nest shared mode from the device token.
      await enable(d.token).expect(403);
    });

    it('revokes the previous user session', async () => {
      const d = await deviceFor();
      await refresh(d.userCookie).expect(401);
      await refresh(d.cookie).expect(200);
    });

    it('refresh keeps shared_device scope and branch', async () => {
      const d = await deviceFor();
      const res = await refresh(d.cookie).expect(200);
      const claims = decodeJwt(res.body.accessToken as string);
      expect(claims.scope).toBe('shared_device');
      expect(claims.bid).toBe(branchA);
    });

    it('cashier cannot enable shared mode', async () => {
      const cashier = await newUser('cashier', branchA);
      const { accessToken, cookie } = await login(cashier.email);
      await enable(accessToken).expect(403);
      await refresh(cookie).expect(200);
    });

    it('requires a working branch the user can admin', async () => {
      const admin = await newUser('admin', branchA);
      const { accessToken } = await login(admin.email);
      await enable(accessToken, branchB).expect(403);
    });
  });

  describe('Leaving shared mode requires password', () => {
    it('rejects missing or wrong password and keeps the device in shared mode', async () => {
      const d = await deviceFor();
      await exit(d.token, {}).expect(400);
      await exit(d.token, { email: d.admin.email, password: 'wrong password' }).expect(401);
      // Device still works: refresh keeps it in shared mode, token still passes the guard.
      await exit(d.token, { email: d.admin.email, password: 'wrong password' }).expect(401);
      const res = await refresh(d.cookie).expect(200);
      expect(decodeJwt(res.body.accessToken as string).scope).toBe('shared_device');
    });

    it('a cashier cannot leave shared mode', async () => {
      const d = await deviceFor();
      const cashier = await newUser('cashier', branchA);
      await exit(d.token, { email: cashier.email, password: PASSWORD }).expect(401);
      await refresh(d.cookie).expect(200);
    });

    it('an admin of another branch cannot leave shared mode', async () => {
      const d = await deviceFor();
      const other = await newUser('admin', branchB);
      await exit(d.token, { email: other.email, password: PASSWORD }).expect(401);
    });

    it('an inactive admin cannot leave shared mode', async () => {
      const d = await deviceFor();
      const admin = await newUser('admin', branchA);
      await inTx(migrator, tenantId, (c) =>
        c.query("update users set status = 'inactive' where id = $1", [admin.userId]),
      );
      await exit(d.token, { email: admin.email, password: PASSWORD }).expect(401);
    });

    it('an admin of the branch leaves shared mode and gets a user session', async () => {
      const d = await deviceFor();
      const other = await newUser('admin', branchA);
      const res = await exit(d.token, { email: other.email, password: PASSWORD }).expect(200);
      const claims = decodeJwt(res.body.accessToken as string);
      expect(claims.scope).toBe('user');
      expect(claims.sub).toBe(other.userId);
      const newCookie = cookieValue(res);
      // Device session is revoked; the new user session works.
      await refresh(d.cookie).expect(401);
      await refresh(newCookie).expect(200);
      await http()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${res.body.accessToken as string}`)
        .expect(200);
    });

    it('a tenant-wide owner can leave shared mode', async () => {
      const d = await deviceFor();
      const owner = await newUser('owner');
      const res = await exit(d.token, { email: owner.email, password: PASSWORD }).expect(200);
      expect(decodeJwt(res.body.accessToken as string).scope).toBe('user');
    });

    it('exit with a user token is forbidden', async () => {
      const admin = await newUser('admin', branchA);
      const { accessToken } = await login(admin.email);
      await exit(accessToken, { email: admin.email, password: PASSWORD }).expect(403);
    });
  });
});
