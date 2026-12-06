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

describe('operator PIN management', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  let hasher: PasswordHasher;
  const tenants: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    tokens = app.get(AccessTokenService);
    hasher = app.get(PasswordHasher);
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
    const admin = await createUser(migrator, t);
    await assignRole(migrator, t, admin, 'admin', branch);
    const cashier = await createUser(migrator, t);
    await assignRole(migrator, t, cashier, 'cashier', branch);
    const washer = await createUser(migrator, t);
    await assignRole(migrator, t, washer, 'washer', branch);
    const otherWasher = await createUser(migrator, t);
    await assignRole(migrator, t, otherWasher, 'washer', other);
    return { t, branch, admin, cashier, washer, otherWasher };
  };

  const call = async (
    method: 'put' | 'post' | 'delete',
    userId: string,
    tid: string,
    branch: string,
    path: string,
    body?: object,
  ) =>
    http()
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${await tokens.sign({ sub: userId, tid, sid: newId() })}`)
      .set(BRANCH_ID_HEADER, branch)
      .send(body);

  const pinRow = async (tid: string, userId: string) =>
    (
      await inTx(migrator, tid, (c) =>
        c.query<{ pin_hash: string | null; pin_failed_count: number; locked: boolean }>(
          'select pin_hash, pin_failed_count, pin_locked_until > now() as locked from users where id = $1',
          [userId],
        ),
      )
    ).rows[0]!;

  const lock = (tid: string, userId: string) =>
    inTx(migrator, tid, (c) =>
      c.query(
        "update users set pin_failed_count = 5, pin_locked_until = now() + interval '10 minutes' where id = $1",
        [userId],
      ),
    );

  it('Admin sets a PIN', async () => {
    const s = await setup();
    const res = await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, {
      pin: '4821',
    });
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    const row = await pinRow(s.t, s.washer);
    expect(row.pin_hash).toMatch(/^\$argon2id\$/);
    expect(row.pin_hash).not.toBe('4821');
    expect(await hasher.verify(row.pin_hash!, '4821')).toBe(true);
    const list = await http()
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${await tokens.sign({ sub: s.admin, tid: s.t, sid: newId() })}`)
      .set(BRANCH_ID_HEADER, s.branch);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(/argon2|pin_hash|pinHash|pin_failed/i);
    const washer = list.body.find((u: { id: string }) => u.id === s.washer);
    expect(washer).toMatchObject({ hasPin: true, pinLocked: false });
  });

  it('Non-numeric or wrong-length PIN is rejected', async () => {
    const s = await setup();
    for (const pin of ['12a4', '482', '48211', '']) {
      const res = await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, { pin });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_ERROR);
    }
    expect((await pinRow(s.t, s.washer)).pin_hash).toBeNull();
  });

  it('Trivial PINs are rejected', async () => {
    const s = await setup();
    for (const pin of ['1234', '0000']) {
      const res = await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, { pin });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe(ErrorCode.VALIDATION_ERROR);
    }
  });

  it('Admin unlocks (idempotent)', async () => {
    const s = await setup();
    await lock(s.t, s.washer);
    for (let i = 0; i < 2; i++) {
      const res = await call('post', s.admin, s.t, s.branch, `/operators/${s.washer}/unlock`);
      expect(res.status).toBe(204);
    }
    const row = await pinRow(s.t, s.washer);
    expect(row.pin_failed_count).toBe(0);
    expect(row.locked).toBeNull();
  });

  it('re-setting a PIN resets lockout counters', async () => {
    const s = await setup();
    await lock(s.t, s.washer);
    await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, { pin: '4821' }).then(
      (r) => expect(r.status).toBe(204),
    );
    const row = await pinRow(s.t, s.washer);
    expect(row.pin_failed_count).toBe(0);
    expect(row.locked).toBeNull();
  });

  it('clears a PIN', async () => {
    const s = await setup();
    await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, { pin: '4821' });
    const res = await call('delete', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`);
    expect(res.status).toBe(204);
    expect((await pinRow(s.t, s.washer)).pin_hash).toBeNull();
  });

  it('cashier is forbidden', async () => {
    const s = await setup();
    const res = await call('put', s.cashier, s.t, s.branch, `/operators/${s.washer}/pin`, {
      pin: '4821',
    });
    expect(res.status).toBe(403);
  });

  it('unknown user, other-branch user and other-tenant user are 404', async () => {
    const s = await setup();
    const o = await setup();
    const ids = [newId(), s.otherWasher, o.washer];
    for (const id of ids) {
      for (const [m, p, b] of [
        ['put', `/operators/${id}/pin`, { pin: '4821' }],
        ['post', `/operators/${id}/unlock`, undefined],
        ['delete', `/operators/${id}/pin`, undefined],
      ] as const) {
        const res = await call(m, s.admin, s.t, s.branch, p, b);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe(ErrorCode.NOT_FOUND);
      }
    }
  });

  it('inactive user cannot be given a PIN; owner-only user is 404', async () => {
    const s = await setup();
    await inTx(migrator, s.t, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [s.washer]),
    );
    const res = await call('put', s.admin, s.t, s.branch, `/operators/${s.washer}/pin`, {
      pin: '4821',
    });
    expect(res.status).toBe(404);
    const owner = await createUser(migrator, s.t);
    await assignRole(migrator, s.t, owner, 'owner');
    const r2 = await call('put', s.admin, s.t, s.branch, `/operators/${owner}/pin`, {
      pin: '4821',
    });
    expect(r2.status).toBe(404);
  });
});
