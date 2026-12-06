import 'reflect-metadata';
import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiErrorSchema,
  branchSchema,
  BRANCH_ID_HEADER,
  ErrorCode,
  meResponseSchema,
} from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import { BranchScoped } from '../src/access/branch-scoped.decorator.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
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

@Controller('scoped')
class ScopedTestController {
  @BranchScoped()
  @Get()
  get() {
    return { ok: true };
  }
}

@Module({ imports: [AppModule], controllers: [ScopedTestController] })
class TestModule {}

describe('branch management (owner-only)', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];

  beforeAll(async () => {
    migrator = migratorPool();
    app = await NestFactory.create(TestModule, { logger: ['error'] });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
    tokens = app.get(AccessTokenService);
  });

  afterAll(async () => {
    await app?.close();
    if (migrator) {
      await cleanupAll(migrator, tenants);
      await migrator.end();
    }
  });

  const setup = async () => {
    const t = await createTenant(migrator, { tradeName: 'Trade' });
    tenants.push(t);
    const branch = await createBranch(migrator, t, { name: 'Main' });
    const owner = await createUser(migrator, t);
    await assignRole(migrator, t, owner, 'owner');
    const admin = await createUser(migrator, t);
    await assignRole(migrator, t, admin, 'admin', branch);
    const cashier = await createUser(migrator, t);
    await assignRole(migrator, t, cashier, 'cashier', branch);
    return { t, branch, owner, admin, cashier };
  };

  const api = async (
    method: 'get' | 'post' | 'patch',
    path: string,
    userId: string,
    tid: string,
    opts: { body?: object; branchId?: string } = {},
  ) => {
    const r = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Authorization', `Bearer ${await tokens.sign({ sub: userId, tid, sid: newId() })}`);
    if (opts.branchId) r.set(BRANCH_ID_HEADER, opts.branchId);
    return opts.body ? r.send(opts.body) : r;
  };

  it('Owner creates a branch', async () => {
    const { t, owner } = await setup();
    const res = await api('post', '/branches', owner, t, {
      body: { name: '  Norte  ', address: 'Av. 1' },
    });
    expect(res.status).toBe(201);
    const created = branchSchema.parse(res.body);
    expect(created).toMatchObject({ name: 'Norte', address: 'Av. 1', status: 'active' });

    const list = await api('get', '/branches', owner, t);
    expect(list.status).toBe(200);
    expect((list.body as { id: string }[]).map((b) => b.id)).toContain(created.id);
    const { rows } = await inTx(migrator, t, (c) =>
      c.query('select tenant_id from branches where id = $1', [created.id]),
    );
    expect(rows[0].tenant_id).toBe(t);
  });

  it('ignores a tenant_id supplied in the body', async () => {
    const { t, owner } = await setup();
    const other = await createTenant(migrator);
    tenants.push(other);
    const res = await api('post', '/branches', owner, t, {
      body: { name: 'X', tenant_id: other, tenantId: other },
    });
    expect(res.status).toBe(201);
    const { rows } = await inTx(migrator, t, (c) =>
      c.query('select tenant_id from branches where id = $1', [res.body.id]),
    );
    expect(rows[0].tenant_id).toBe(t);
  });

  it('gets one branch and validates the id', async () => {
    const { t, owner, branch } = await setup();
    const ok = await api('get', `/branches/${branch}`, owner, t);
    expect(ok.status).toBe(200);
    expect(branchSchema.parse(ok.body).id).toBe(branch);
    const bad = await api('get', '/branches/not-a-uuid', owner, t);
    expect(bad.status).toBe(400);
    expect(apiErrorSchema.parse(bad.body).code).toBe(ErrorCode.VALIDATION_ERROR);
    expect((await api('patch', '/branches/nope', owner, t, { body: { name: 'a' } })).status).toBe(
      400,
    );
    expect((await api('post', '/branches/nope/deactivate', owner, t)).status).toBe(400);
    const unknown = await api('get', `/branches/${newId()}`, owner, t);
    expect(unknown.status).toBe(404);
    expect(apiErrorSchema.parse(unknown.body).code).toBe(ErrorCode.NOT_FOUND);
  });

  it('renames a branch and validates the name', async () => {
    const { t, owner, branch } = await setup();
    const res = await api('patch', `/branches/${branch}`, owner, t, { body: { name: ' Centro ' } });
    expect(res.status).toBe(200);
    expect(branchSchema.parse(res.body).name).toBe('Centro');
    for (const body of [{ name: '   ' }, { name: '' }, {}, { name: 'x'.repeat(121) }]) {
      const bad = await api('patch', `/branches/${branch}`, owner, t, { body });
      expect(bad.status).toBe(400);
      expect(apiErrorSchema.parse(bad.body).code).toBe(ErrorCode.VALIDATION_ERROR);
    }
    const bad = await api('post', '/branches', owner, t, { body: { name: ' ' } });
    expect(bad.status).toBe(400);
  });

  it('Deactivated branch rejects new operations but stays readable', async () => {
    const { t, owner, branch } = await setup();
    const second = branchSchema.parse(
      (await api('post', '/branches', owner, t, { body: { name: 'Second' } })).body,
    );
    expect((await api('get', '/scoped', owner, t, { branchId: second.id })).status).toBe(200);

    const off = await api('post', `/branches/${second.id}/deactivate`, owner, t);
    expect(off.status).toBe(200);
    expect(branchSchema.parse(off.body).status).toBe('inactive');
    // Idempotent.
    const again = await api('post', `/branches/${second.id}/deactivate`, owner, t);
    expect(again.status).toBe(200);
    expect(branchSchema.parse(again.body).status).toBe('inactive');

    const denied = await api('get', '/scoped', owner, t, { branchId: second.id });
    expect(denied.status).toBe(403);
    expect(denied.body.message).toBe('Branch is inactive');

    const me = meResponseSchema.parse((await api('get', '/me', owner, t)).body);
    expect(me.branches.map((b) => b.id)).toEqual([branch]);

    // Still readable for history.
    const list = (await api('get', '/branches', owner, t)).body as { id: string; status: string }[];
    expect(list.find((b) => b.id === second.id)?.status).toBe('inactive');
    expect((await api('get', `/branches/${second.id}`, owner, t)).status).toBe(200);
  });

  it('cannot deactivate the last active branch', async () => {
    const { t, owner, branch } = await setup();
    const res = await api('post', `/branches/${branch}/deactivate`, owner, t);
    expect(res.status).toBe(409);
    expect(apiErrorSchema.parse(res.body).code).toBe(ErrorCode.CONFLICT);
    const get = await api('get', `/branches/${branch}`, owner, t);
    expect(get.body.status).toBe('active');
  });

  it('Cross-tenant read by identifier is denied', async () => {
    const a = await setup();
    const b = await setup();
    const read = await api('get', `/branches/${b.branch}`, a.owner, a.t);
    expect(read.status).toBe(404);
    expect(apiErrorSchema.parse(read.body).code).toBe(ErrorCode.NOT_FOUND);
    const unknown = await api('get', `/branches/${newId()}`, a.owner, a.t);
    expect(read.body.message).toBe(unknown.body.message);

    const patch = await api('patch', `/branches/${b.branch}`, a.owner, a.t, {
      body: { name: 'Hacked' },
    });
    expect(patch.status).toBe(404);
    const deact = await api('post', `/branches/${b.branch}/deactivate`, a.owner, a.t);
    expect(deact.status).toBe(404);
    const { rows } = await inTx(migrator, b.t, (c) =>
      c.query('select name, status from branches where id = $1', [b.branch]),
    );
    expect(rows[0]).toEqual({ name: 'Main', status: 'active' });
  });

  it('Listing only returns own tenant data', async () => {
    const a = await setup();
    const b = await setup();
    const list = (await api('get', '/branches', a.owner, a.t)).body as { id: string }[];
    expect(list.map((x) => x.id)).toEqual([a.branch]);
    expect(list.map((x) => x.id)).not.toContain(b.branch);
  });

  it('admin and cashier are denied on every endpoint', async () => {
    const { t, branch, admin, cashier } = await setup();
    for (const user of [admin, cashier]) {
      for (const [method, path, body] of [
        ['get', '/branches'],
        ['get', `/branches/${branch}`],
        ['post', '/branches', { name: 'X' }],
        ['patch', `/branches/${branch}`, { name: 'X' }],
        ['post', `/branches/${branch}/deactivate`],
      ] as const) {
        const res = await api(method, path, user, t, body ? { body } : {});
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(apiErrorSchema.parse(res.body).code).toBe(ErrorCode.FORBIDDEN);
      }
    }
  });
});
