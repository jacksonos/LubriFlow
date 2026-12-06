import 'reflect-metadata';
import { Controller, Module, Post, Query, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRANCH_ID_HEADER, OPERATOR_ASSERTION_HEADER, apiErrorSchema } from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import { BranchScoped } from '../src/access/branch-scoped.decorator.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { SharedDeviceAllowed } from '../src/auth/shared-device-allowed.decorator.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import { newId } from '../src/db/ids.js';
import {
  CurrentOperator,
  RequiresOperator,
  type CurrentOperatorInfo,
} from '../src/operators/requires-operator.decorator.js';
import {
  assignRole,
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

/** Test-only stand-in for a business action. */
@BranchScoped()
@SharedDeviceAllowed()
@Controller('__test')
class DemoController {
  @RequiresOperator()
  @Post('operator-action')
  act(@CurrentOperator() op: CurrentOperatorInfo, @Query('fail') fail?: string) {
    if (fail === '1') throw new Error('boom');
    return { operatorId: op.operatorId };
  }
}

@Module({ imports: [AppModule], controllers: [DemoController] })
class TestModule {}

describe('@RequiresOperator', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];

  beforeAll(async () => {
    app = await NestFactory.create(TestModule, { logger: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    migrator = migratorPool();
    tokens = app.get(AccessTokenService);
  });
  afterAll(async () => {
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app?.close();
  });

  const session = async (t: string, admin: string, branch: string) => {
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
    return { sid, device };
  };

  const setup = async () => {
    const t = await createTenant(migrator);
    tenants.push(t);
    const branch = await createBranch(migrator, t);
    const other = await createBranch(migrator, t, { name: 'Other' });
    const admin = await createUser(migrator, t, { name: 'Admin' });
    await assignRole(migrator, t, admin, 'admin', branch);
    await assignRole(migrator, t, admin, 'admin', other);
    const op = await createUser(migrator, t, { name: 'Wendy' });
    await assignRole(migrator, t, op, 'washer', branch);
    const { sid, device } = await session(t, admin, branch);
    const userToken = await tokens.sign({ sub: admin, tid: t, sid: newId(), scope: 'user' });
    return { t, branch, other, admin, op, sid, device, userToken };
  };
  type S = Awaited<ReturnType<typeof setup>>;

  /** Inserts an assertion row (like identify does) and signs it. */
  const assertion = async (
    s: S,
    o: { sid?: string; bid?: string; expired?: boolean; ttl?: number } = {},
  ) => {
    const jti = newId();
    const sid = o.sid ?? s.sid;
    await inTx(migrator, s.t, (c) =>
      c.query(
        `insert into operator_assertions (jti, tenant_id, user_id, device_session_id, expires_at)
         values ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
        [jti, s.t, s.op, sid, o.expired ? -5 : 60],
      ),
    );
    return tokens.signOperatorAssertion({
      jti,
      sub: s.op,
      tid: s.t,
      sid,
      bid: o.bid ?? s.branch,
      ttlSeconds: o.ttl ?? 60,
    });
  };
  const consumed = async (s: S, jti: string) =>
    (
      await inTx(migrator, s.t, (c) =>
        c.query<{ consumed_at: Date | null }>(
          'select consumed_at from operator_assertions where jti = $1',
          [jti],
        ),
      )
    ).rows[0]!.consumed_at;

  const act = (s: S, a?: string, query = '', token = s.device, branch = s.branch) => {
    const r = request(app.getHttpServer())
      .post(`/api/v1/__test/operator-action${query}`)
      .set('Authorization', `Bearer ${token}`)
      .set(BRANCH_ID_HEADER, branch);
    return a ? r.set(OPERATOR_ASSERTION_HEADER, a) : r;
  };
  const jtiOf = (a: string) =>
    (JSON.parse(Buffer.from(a.split('.')[1]!, 'base64url').toString()) as { jti: string }).jti;

  it('attributes the action to the identified operator and consumes the assertion', async () => {
    const s = await setup();
    const a = await assertion(s);
    const res = await act(s, a).expect(201);
    expect(res.body).toEqual({ operatorId: s.op });
    expect(await consumed(s, jtiOf(a))).not.toBeNull();
  });

  it('Identification expires: 401 and nothing attributed', async () => {
    const s = await setup();
    const a = await assertion(s, { expired: true });
    const res = await act(s, a).expect(401);
    expect(apiErrorSchema.parse(res.body)).toMatchObject({
      code: 'OPERATOR_IDENTIFICATION_REQUIRED',
      message: 'Operator identification expired or already used',
    });
    expect(await consumed(s, jtiOf(a))).toBeNull();
    // A JWT whose exp has passed is rejected as well.
    await act(s, await assertion(s, { ttl: -5 })).expect(401);
  });

  it('second use of the same assertion is rejected', async () => {
    const s = await setup();
    const a = await assertion(s);
    await act(s, a).expect(201);
    await act(s, a).expect(401);
  });

  it('a failed action does not consume the assertion; retry succeeds', async () => {
    const s = await setup();
    const a = await assertion(s);
    await act(s, a, '?fail=1').expect(500);
    expect(await consumed(s, jtiOf(a))).toBeNull();
    const res = await act(s, a).expect(201);
    expect(res.body).toEqual({ operatorId: s.op });
  });

  it('assertion from another device session is rejected', async () => {
    const s = await setup();
    const { sid } = await session(s.t, s.admin, s.branch);
    await act(s, await assertion(s, { sid })).expect(401);
  });

  it('revoked device session: previously issued assertion is rejected', async () => {
    const s = await setup();
    const a = await assertion(s);
    await inTx(migrator, s.t, (c) =>
      c.query('update auth_sessions set revoked_at = now() where id = $1', [s.sid]),
    );
    const res = await act(s, a).expect(401);
    expect(apiErrorSchema.parse(res.body).code).toBe('UNAUTHENTICATED');
    expect(await consumed(s, jtiOf(a))).toBeNull();
  });

  it('assertion for another branch is rejected', async () => {
    const s = await setup();
    await act(s, await assertion(s, { bid: s.other })).expect(401);
  });

  it('missing header: 401 Operator identification required', async () => {
    const s = await setup();
    const res = await act(s).expect(401);
    expect(apiErrorSchema.parse(res.body)).toMatchObject({
      code: 'OPERATOR_IDENTIFICATION_REQUIRED',
      message: 'Operator identification required',
    });
    await act(s, 'garbage').expect(401);
  });

  it('inactive operator is rejected', async () => {
    const s = await setup();
    const a = await assertion(s);
    await inTx(migrator, s.t, (c) =>
      c.query(`update users set status = 'inactive' where id = $1`, [s.op]),
    );
    await act(s, a).expect(401);
  });

  it('user-scope token on the demo route: 403', async () => {
    const s = await setup();
    await act(s, await assertion(s), '', s.userToken).expect(403);
  });
});
