import type { INestApplication } from '@nestjs/common';
import { decodeJwt } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BRANCH_ID_HEADER,
  ErrorCode,
  apiErrorSchema,
  identifyResponseSchema,
  operatorListItemSchema,
} from '@lubriflow/shared';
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

const PIN = '4821';

describe('operator identification', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    tokens = app.get(AccessTokenService);
  });

  afterAll(async () => {
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  const setup = async () => {
    const t = await createTenant(migrator);
    tenants.push(t);
    const branch = await createBranch(migrator, t);
    const other = await createBranch(migrator, t, { name: 'Other' });
    const admin = await createUser(migrator, t, { name: 'Admin' });
    await assignRole(migrator, t, admin, 'admin', branch);
    // A real device session (assertions reference it).
    const sid = newId();
    await inTx(migrator, t, (c) =>
      c.query(
        `insert into auth_sessions (id, tenant_id, user_id, kind, branch_id) values ($1, $2, $3, 'shared_device', $4)`,
        [sid, t, admin, branch],
      ),
    );
    const device = await tokens.sign({
      sub: admin,
      tid: t,
      sid,
      scope: 'shared_device',
      bid: branch,
    });
    const userToken = await tokens.sign({ sub: admin, tid: t, sid: newId(), scope: 'user' });
    const adminToken = await tokens.sign({ sub: admin, tid: t, sid: newId() });
    return { t, branch, other, admin, sid, device, userToken, adminToken };
  };
  type S = Awaited<ReturnType<typeof setup>>;

  const operator = async (s: S, name: string, role = 'washer', branch = s.branch, pin = PIN) => {
    const id = await createUser(migrator, s.t, { name });
    await assignRole(migrator, s.t, id, role, branch);
    if (pin) {
      const hash = await app.get(PasswordHasher).hash(pin);
      await inTx(migrator, s.t, (c) =>
        c.query('update users set pin_hash = $1 where id = $2', [hash, id]),
      );
    }
    return id;
  };
  const identify = (s: S, userId: string, pin: string, token = s.device, branch = s.branch) =>
    http()
      .post('/api/v1/operator-auth/identify')
      .set('Authorization', `Bearer ${token}`)
      .set(BRANCH_ID_HEADER, branch)
      .send({ userId, pin });

  const list = (s: S, token = s.device, branch = s.branch) =>
    http()
      .get('/api/v1/operator-auth/operators')
      .set('Authorization', `Bearer ${token}`)
      .set(BRANCH_ID_HEADER, branch);

  const row = async (s: S, id: string) =>
    (
      await inTx(migrator, s.t, (c) =>
        c.query<{ pin_hash: string; pin_failed_count: number; locked: boolean | null }>(
          'select pin_hash, pin_failed_count, pin_locked_until > now() as locked from users where id = $1',
          [id],
        ),
      )
    ).rows[0]!;

  const assertions = async (s: S, id: string) =>
    (
      await inTx(migrator, s.t, (c) =>
        c.query<{ jti: string; device_session_id: string; consumed_at: Date | null }>(
          'select jti, device_session_id, consumed_at from operator_assertions where user_id = $1',
          [id],
        ),
      )
    ).rows;

  it('Successful identification', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    const res = await identify(s, w, PIN).expect(200);
    const body = identifyResponseSchema.parse(res.body);
    expect(body.operator).toEqual({ id: w, name: 'Wendy' });
    expect(body.expiresIn).toBe(60);
    const claims = decodeJwt(body.assertion);
    expect(claims).toMatchObject({
      typ: 'operator_assertion',
      sub: w,
      tid: s.t,
      sid: s.sid,
      bid: s.branch,
    });
    expect(claims.exp! - claims.iat!).toBe(60);
    const rows = await assertions(s, w);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.jti).toBe(claims.jti);
    expect(rows[0]!.device_session_id).toBe(s.sid);
    expect(rows[0]!.consumed_at).toBeNull();
    // An assertion is not an access token.
    await http().get('/api/v1/me').set('Authorization', `Bearer ${body.assertion}`).expect(401);
  });

  it('Wrong PIN: 401, no assertion, counter persisted and reset on success', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    for (let i = 1; i <= 2; i++) {
      const res = await identify(s, w, '9999').expect(401);
      expect(apiErrorSchema.parse(res.body)).toMatchObject({
        code: ErrorCode.INVALID_CREDENTIALS,
        message: 'Identification failed',
      });
      expect((await row(s, w)).pin_failed_count).toBe(i);
    }
    expect(await assertions(s, w)).toHaveLength(0);
    await identify(s, w, PIN).expect(200);
    expect((await row(s, w)).pin_failed_count).toBe(0);
  });

  it('Operator is locked out after 5 failures, even with the correct PIN', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    for (let i = 0; i < 5; i++) await identify(s, w, '9999').expect(401);
    const r = await row(s, w);
    expect(r.locked).toBe(true);
    expect(r.pin_failed_count).toBe(0);
    const res = await identify(s, w, PIN).expect(429);
    expect(res.body).toMatchObject({
      statusCode: 429,
      code: ErrorCode.RATE_LIMITED,
      message: 'Operator temporarily locked',
    });
    const retry = Number(res.headers['retry-after']);
    expect(retry).toBeGreaterThan(14 * 60);
    expect(retry).toBeLessThanOrEqual(15 * 60);
    expect(await assertions(s, w)).toHaveLength(0);
    // The list flags the lock.
    const l = (await list(s).expect(200)).body as Array<{ id: string; locked: boolean }>;
    expect(l.find((o) => o.id === w)!.locked).toBe(true);
  });

  it('Admin unlocks, then the operator identifies', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    for (let i = 0; i < 5; i++) await identify(s, w, '9999').expect(401);
    await identify(s, w, PIN).expect(429);
    await http()
      .post(`/api/v1/operators/${w}/unlock`)
      .set('Authorization', `Bearer ${s.adminToken}`)
      .set(BRANCH_ID_HEADER, s.branch)
      .expect(204);
    await identify(s, w, PIN).expect(200);
  });

  it('Operator list: branch operators with a PIN, ordered by name, no secrets', async () => {
    const s = await setup();
    const b = await operator(s, 'Bruno', 'technician');
    const a = await operator(s, 'Ana');
    await operator(s, 'NoPin', 'washer', s.branch, '');
    await operator(s, 'Elsewhere', 'washer', s.other);
    const gone = await operator(s, 'Gone');
    await inTx(migrator, s.t, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [gone]),
    );
    const res = await list(s).expect(200);
    const items = (res.body as unknown[]).map((i) => operatorListItemSchema.parse(i));
    expect(items).toEqual([
      { id: a, name: 'Ana', locked: false },
      { id: b, name: 'Bruno', locked: false },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/pin|hash|argon/i);
  });

  it('Revoked device session cannot identify (401 UNAUTHENTICATED)', async () => {
    const s = await setup();
    const id = await operator(s, 'Wendy');
    await inTx(migrator, s.t, (c) =>
      c.query('update auth_sessions set revoked_at = now() where id = $1', [s.sid]),
    );
    const res = await identify(s, id, PIN).expect(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    expect(await assertions(s, id)).toHaveLength(0);
  });

  it('Operator from another branch cannot identify', async () => {
    const s = await setup();
    const o = await operator(s, 'Elsewhere', 'washer', s.other);
    expect((await list(s).expect(200)).body).toEqual([]);
    const res = await identify(s, o, PIN).expect(401);
    expect(res.body.message).toBe('Identification failed');
    expect(res.body.code).toBe(ErrorCode.INVALID_CREDENTIALS);
    expect(await assertions(s, o)).toHaveLength(0);
  });

  it('Deactivated operator cannot identify', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    await inTx(migrator, s.t, (c) =>
      c.query("update users set status = 'inactive' where id = $1", [w]),
    );
    expect((await list(s).expect(200)).body).toEqual([]);
    await identify(s, w, PIN).expect(401);
  });

  it('User without a PIN and unknown users fail generically', async () => {
    const s = await setup();
    const n = await operator(s, 'NoPin', 'washer', s.branch, '');
    expect((await identify(s, n, PIN).expect(401)).body.message).toBe('Identification failed');
    expect((await identify(s, newId(), PIN).expect(401)).body.message).toBe(
      'Identification failed',
    );
  });

  it('Rejects a malformed body', async () => {
    const s = await setup();
    await identify(s, 'nope', PIN).expect(400);
    await identify(s, newId(), '12a4').expect(400);
  });

  it('Requires a shared-device token pinned to its branch', async () => {
    const s = await setup();
    const w = await operator(s, 'Wendy');
    await identify(s, w, PIN, s.userToken).expect(403);
    await identify(s, w, PIN, s.adminToken).expect(403);
    await list(s, s.userToken).expect(403);
    await list(s, s.adminToken).expect(403);
    await identify(s, w, PIN, s.device, s.other).expect(403);
    await list(s, s.device, s.other).expect(403);
    expect(await assertions(s, w)).toHaveLength(0);
  });
});
