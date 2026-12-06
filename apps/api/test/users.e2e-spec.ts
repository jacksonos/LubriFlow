import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRANCH_ID_HEADER, ErrorCode } from '@lubriflow/shared';
import { createApp } from '../src/app.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { newId } from '../src/db/ids.js';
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
const rnd = () => Math.floor(Math.random() * 250);

describe('users module', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    tokens = app.get(AccessTokenService);
  });

  afterAll(async () => {
    delete process.env.TRUST_PROXY;
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  const setup = async () => {
    const t = await createTenant(migrator);
    tenants.push(t);
    const branch = await createBranch(migrator, t);
    const other = await createBranch(migrator, t, { name: 'Other' });
    const owner = await createUser(migrator, t);
    await assignRole(migrator, t, owner, 'owner');
    const admin = await createUser(migrator, t);
    await assignRole(migrator, t, admin, 'admin', branch);
    const cashier = await createUser(migrator, t);
    await assignRole(migrator, t, cashier, 'cashier', branch);
    return { t, branch, other, owner, admin, cashier };
  };

  const as = async (userId: string, tid: string, branch: string) => {
    const auth = `Bearer ${await tokens.sign({ sub: userId, tid, sid: newId() })}`;
    const mk = (m: 'get' | 'post' | 'delete', path: string) =>
      http()[m](`/api/v1${path}`).set('Authorization', auth).set(BRANCH_ID_HEADER, branch);
    return {
      get: (p: string) => mk('get', p),
      post: (p: string, body?: object) => mk('post', p).send(body),
      del: (p: string) => mk('delete', p),
    };
  };

  const roleRows = async (tid: string, userId: string) =>
    (
      await inTx(migrator, tid, (c) =>
        c.query<{ id: string; role: string; branch_id: string | null }>(
          'select id, role, branch_id from user_roles where user_id = $1',
          [userId],
        ),
      )
    ).rows;

  it('admin creates a washer in their branch (no email) and it is listed', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const res = await a
      .post('/users', { name: 'Wash', roles: [{ role: 'washer', branchId: s.branch }] })
      .expect(201);
    expect(res.body.email).toBeNull();
    expect(res.body.roles).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toMatch(/password_hash|pin_hash|passwordHash|pinHash/);
    const list = await a.get('/users').expect(200);
    expect(list.body.some((u: { id: string }) => u.id === res.body.id)).toBe(true);
    expect(list.body.some((u: { id: string }) => u.id === s.owner)).toBe(true);
    expect(JSON.stringify(list.body)).not.toMatch(/password_hash|pin_hash|passwordHash|pinHash/);
    const { rows } = await inTx(migrator, s.t, (c) =>
      c.query('select password_hash from users where id = $1', [res.body.id]),
    );
    expect(rows[0].password_hash).toBeNull();
  });

  it('creates a cashier with hashed password and lowercased email; cashier without email is 400', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const email = `Mixed-${newId()}@Example.com`;
    const res = await a
      .post('/users', {
        name: 'C',
        email,
        password: PASSWORD,
        roles: [{ role: 'cashier', branchId: s.branch }],
      })
      .expect(201);
    expect(res.body.email).toBe(email.toLowerCase());
    const { rows } = await inTx(migrator, s.t, (c) =>
      c.query('select password_hash from users where id = $1', [res.body.id]),
    );
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    const bad = await a
      .post('/users', { name: 'C2', roles: [{ role: 'cashier', branchId: s.branch }] })
      .expect(400);
    expect(bad.body.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('duplicate email (case-insensitive) is 409', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const email = `dup-${newId()}@example.com`;
    const body = {
      name: 'D',
      email,
      password: PASSWORD,
      roles: [{ role: 'cashier', branchId: s.branch }],
    };
    await a.post('/users', body).expect(201);
    const res = await a.post('/users', { ...body, email: email.toUpperCase() }).expect(409);
    expect(res.body.code).toBe(ErrorCode.CONFLICT);
  });

  it('admin cannot grant admin/owner or act in another branch', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const target = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, target, 'cashier', s.branch);
    for (const body of [
      { role: 'admin', branchId: s.branch },
      { role: 'owner', branchId: null },
      { role: 'washer', branchId: s.other },
    ]) {
      const res = await a.post(`/users/${target}/roles`, body).expect(403);
      expect(res.body.code).toBe(ErrorCode.FORBIDDEN);
    }
    await a
      .post('/users', { name: 'X', roles: [{ role: 'washer', branchId: s.other }] })
      .expect(403);
    await a

      .post('/users', {
        name: 'X',
        email: `x-${newId()}@example.com`,
        password: PASSWORD,
        roles: [{ role: 'admin', branchId: s.branch }],
      })
      .expect(403);
    expect(await roleRows(s.t, target)).toHaveLength(1);
  });

  it('unknown role is rejected with 400 VALIDATION_ERROR', async () => {
    const s = await setup();
    const o = await as(s.owner, s.t, s.branch);
    const target = await createUser(migrator, s.t);
    const res = await o
      .post(`/users/${target}/roles`, { role: 'superuser', branchId: s.branch })
      .expect(400);
    expect(res.body.code).toBe(ErrorCode.VALIDATION_ERROR);
  });

  it('owner grants admin in any branch and owner; branch of another tenant fails', async () => {
    const s = await setup();
    const foreign = await createTenant(migrator);
    tenants.push(foreign);
    const foreignBranch = await createBranch(migrator, foreign);
    const o = await as(s.owner, s.t, s.branch);
    const target = await createUser(migrator, s.t);
    await o.post(`/users/${target}/roles`, { role: 'admin', branchId: s.other }).expect(201);
    await o.post(`/users/${target}/roles`, { role: 'owner', branchId: null }).expect(201);
    await o.post(`/users/${target}/roles`, { role: 'owner', branchId: null }).expect(409);
    const target2 = await createUser(migrator, s.t);
    await o.post(`/users/${target2}/roles`, { role: 'admin', branchId: foreignBranch }).expect(404);
    await o
      .post('/users', { name: 'F', roles: [{ role: 'washer', branchId: foreignBranch }] })
      .expect(404);
    await o.post(`/users/${newId()}/roles`, { role: 'admin', branchId: s.other }).expect(404);
  });

  it('target user of another tenant is 404', async () => {
    const s = await setup();
    const foreign = await createTenant(migrator);
    tenants.push(foreign);
    const fu = await createUser(migrator, foreign);
    const o = await as(s.owner, s.t, s.branch);
    await o.post(`/users/${fu}/deactivate`).expect(404);
    await o.post(`/users/${fu}/roles`, { role: 'washer', branchId: s.branch }).expect(404);
  });

  it('last owner cannot remove own owner role or deactivate self; two owners allows it', async () => {
    const s = await setup();
    const o = await as(s.owner, s.t, s.branch);
    const [own] = await roleRows(s.t, s.owner);
    const r1 = await o.del(`/users/${s.owner}/roles/${own!.id}`).expect(409);
    expect(r1.body.code).toBe(ErrorCode.CONFLICT);
    expect(r1.body.message).toBe('A tenant needs at least one owner');
    await o.post(`/users/${s.owner}/deactivate`).expect(409);
    // an inactive second owner does not count
    const second = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, second, 'owner');
    await inTx(migrator, s.t, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [second]),
    );
    await o.del(`/users/${s.owner}/roles/${own!.id}`).expect(409);
    await inTx(migrator, s.t, (c) =>
      c.query("update users set status = 'active' where id = $1", [second]),
    );
    await o.del(`/users/${s.owner}/roles/${own!.id}`).expect(204);
    expect(await roleRows(s.t, s.owner)).toHaveLength(0);
    // second is now the last owner
    const o2 = await as(second, s.t, s.branch);
    await o2.post(`/users/${second}/deactivate`).expect(409);
  });

  it('concurrent removal of two owners keeps one', async () => {
    const s = await setup();
    const second = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, second, 'owner');
    const a = await as(s.owner, s.t, s.branch);
    const b = await as(second, s.t, s.branch);
    const [ra] = await roleRows(s.t, s.owner);
    const [rb] = await roleRows(s.t, second);
    const [x, y] = await Promise.all([
      a.del(`/users/${second}/roles/${rb!.id}`),
      b.del(`/users/${s.owner}/roles/${ra!.id}`),
    ]);
    expect(x.status === 204 || y.status === 204).toBe(true);
    expect([x.status, y.status].filter((c) => c === 204)).toHaveLength(1);
    expect(
      await roleRows(s.t, s.owner).then(
        async (r) => r.length + (await roleRows(s.t, second)).length,
      ),
    ).toBe(1);
  });

  it('admin cannot deactivate owners/admins/multi-branch users; can deactivate branch staff', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    await a.post(`/users/${s.owner}/deactivate`).expect(403);
    await a.post(`/users/${s.admin}/deactivate`).expect(403);
    const multi = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, multi, 'washer', s.branch);
    await assignRole(migrator, s.t, multi, 'washer', s.other);
    await a.post(`/users/${multi}/deactivate`).expect(403);
    const res = await a.post(`/users/${s.cashier}/deactivate`).expect(200);
    expect(res.body.status).toBe('inactive');
    await a.post(`/users/${s.cashier}/deactivate`).expect(200); // idempotent
  });

  it('admin cannot deactivate a roleless user; owner can', async () => {
    const s = await setup();
    const roleless = await createUser(migrator, s.t);
    const a = await as(s.admin, s.t, s.branch);
    await a.post(`/users/${roleless}/deactivate`).expect(403);
    const o = await as(s.owner, s.t, s.branch);
    const res = await o.post(`/users/${roleless}/deactivate`).expect(200);
    expect(res.body.status).toBe('inactive');
  });

  it('admin can only assign roles to users holding a role in the working branch', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const roleless = await createUser(migrator, s.t);
    const elsewhere = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, elsewhere, 'washer', s.other);
    const body = { role: 'washer', branchId: s.branch };
    // Same 404 as an unknown user: no existence leak for roleless / other-branch users.
    await a.post(`/users/${roleless}/roles`, body).expect(404);
    await a.post(`/users/${elsewhere}/roles`, body).expect(404);
    await a.post(`/users/${newId()}/roles`, body).expect(404);
    await a.post(`/users/${s.cashier}/roles`, body).expect(409); // visible: already has a role here
    const o = await as(s.owner, s.t, s.branch);
    await o.post(`/users/${roleless}/roles`, body).expect(201);
    await o.post(`/users/${elsewhere}/roles`, body).expect(201);
  });

  it('lists hasPin and pinLocked without leaking the hash', async () => {
    const s = await setup();
    await inTx(migrator, s.t, async (c) => {
      await c.query(`update users set pin_hash = 'x-secret-hash' where id = $1`, [s.cashier]);
      await c.query(
        `update users set pin_hash = 'y-secret-hash', pin_locked_until = now() + interval '10 minutes' where id = $1`,
        [s.admin],
      );
    });
    const a = await as(s.admin, s.t, s.branch);
    const res = await a.get('/users').expect(200);
    const by = (id: string) => res.body.find((u: { id: string }) => u.id === id);
    expect(by(s.cashier)).toMatchObject({ hasPin: true, pinLocked: false });
    expect(by(s.admin)).toMatchObject({ hasPin: true, pinLocked: true });
    expect(by(s.owner)).toMatchObject({ hasPin: false, pinLocked: false });
    expect(JSON.stringify(res.body)).not.toMatch(/secret-hash|pin_hash|pinHash/);
  });

  it('admin cannot remove admin/owner roles or roles in other branches', async () => {
    const s = await setup();
    const a = await as(s.admin, s.t, s.branch);
    const [ownerRole] = await roleRows(s.t, s.owner);
    await a.del(`/users/${s.owner}/roles/${ownerRole!.id}`).expect(403);
    const [adminRole] = await roleRows(s.t, s.admin);
    await a.del(`/users/${s.admin}/roles/${adminRole!.id}`).expect(403);
    const w = await createUser(migrator, s.t);
    const otherRole = await assignRole(migrator, s.t, w, 'washer', s.other);
    await a.del(`/users/${w}/roles/${otherRole}`).expect(403);
    const [cashierRole] = await roleRows(s.t, s.cashier);
    await a.del(`/users/${s.cashier}/roles/${cashierRole!.id}`).expect(204);
    await a.del(`/users/${s.cashier}/roles/${cashierRole!.id}`).expect(404);
  });

  it('deactivation revokes sessions (refresh then fails)', async () => {
    const s = await setup();
    const hash = await app.get(PasswordHasher).hash(PASSWORD);
    const email = `login-${newId()}@example.com`;
    await inTx(migrator, s.t, (c) =>
      c.query('update users set email = $1, password_hash = $2 where id = $3', [
        email,
        hash,
        s.cashier,
      ]),
    );
    const login = await http()
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', `10.9.${rnd()}.${rnd()}`)
      .send({ email, password: PASSWORD })
      .expect(200);
    const cookie = (login.headers['set-cookie'] as unknown as string[]).find((x) =>
      x.startsWith('lf_refresh='),
    )!;
    const refresh = () =>
      http()
        .post('/api/v1/auth/refresh')
        .set('X-Requested-With', 'fetch')
        .set('Cookie', cookie.split(';')[0]!);
    const a = await as(s.admin, s.t, s.branch);
    await a.post(`/users/${s.cashier}/deactivate`).expect(200);
    await refresh().expect(401);
  });

  it('cashier gets 403 on every endpoint', async () => {
    const s = await setup();
    const c = await as(s.cashier, s.t, s.branch);
    await c.get('/users').expect(403);
    await c
      .post('/users', { name: 'x', roles: [{ role: 'washer', branchId: s.branch }] })
      .expect(403);
    await c.post(`/users/${s.admin}/roles`, { role: 'washer', branchId: s.branch }).expect(403);
    await c.del(`/users/${s.admin}/roles/${newId()}`).expect(403);
    await c.post(`/users/${s.admin}/deactivate`).expect(403);
  });
});
