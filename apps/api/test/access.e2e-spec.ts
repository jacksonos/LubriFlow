import 'reflect-metadata';
import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, BRANCH_ID_HEADER, ErrorCode, meResponseSchema } from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import {
  BranchScoped,
  CurrentBranch,
  type WorkingBranch,
} from '../src/access/branch-scoped.decorator.js';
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
  get(@CurrentBranch() b: WorkingBranch) {
    return b;
  }
}

@Module({ imports: [AppModule], controllers: [ScopedTestController] })
class TestModule {}

describe('access control: branch roles and working branch', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];

  const tokenFor = async (userId: string, tid: string) =>
    tokens.sign({ sub: userId, tid, sid: newId() });
  const me = async (userId: string, tid: string) => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${await tokenFor(userId, tid)}`)
      .expect(200);
    return meResponseSchema.parse(res.body);
  };
  const scoped = async (userId: string, tid: string, branchId?: string) => {
    const r = request(app.getHttpServer())
      .get('/api/v1/scoped')
      .set('Authorization', `Bearer ${await tokenFor(userId, tid)}`);
    return branchId ? r.set(BRANCH_ID_HEADER, branchId) : r;
  };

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

  const newTenant = async () => {
    const t = await createTenant(migrator, { tradeName: 'Trade' });
    tenants.push(t);
    return t;
  };

  it('User with one branch: /me returns exactly one branch', async () => {
    const t = await newTenant();
    const x = await createBranch(migrator, t, { name: 'X' });
    await createBranch(migrator, t, { name: 'Y' });
    const u = await createUser(migrator, t, { name: 'Ann' });
    await assignRole(migrator, t, u, 'cashier', x);
    const body = await me(u, t);
    expect(body.branches).toEqual([{ id: x, name: 'X', role: 'cashier' }]);
    expect(body.isOwner).toBe(false);
    expect(body.tenant).toEqual({ id: t, tradeName: 'Trade' });
    expect(body.user.id).toBe(u);
  });

  it('Selecting a branch without a role is denied', async () => {
    const t = await newTenant();
    const x = await createBranch(migrator, t);
    const u = await createUser(migrator, t);
    const res = await scoped(u, t, x);
    expect(res.status).toBe(403);
    expect(apiErrorSchema.parse(res.body).code).toBe(ErrorCode.FORBIDDEN);
  });

  it('Owner covers new branches', async () => {
    const t = await newTenant();
    await createBranch(migrator, t, { name: 'A' });
    const o = await createUser(migrator, t);
    await assignRole(migrator, t, o, 'owner');
    const later = await createBranch(migrator, t, { name: 'Later' });
    const res = await scoped(o, t, later).then((r) => {
      expect(r.status).toBe(200);
      return r;
    });
    expect(res.body).toEqual({ branchId: later, role: 'owner' });
    const body = await me(o, t);
    expect(body.isOwner).toBe(true);
    expect(body.branches.map((b) => b.name)).toEqual(['A', 'Later']);
    expect(body.branches.every((b) => b.role === 'owner')).toBe(true);
  });

  it('Role in one branch only', async () => {
    const t = await newTenant();
    const x = await createBranch(migrator, t, { name: 'X' });
    const y = await createBranch(migrator, t, { name: 'Y' });
    const u = await createUser(migrator, t);
    await assignRole(migrator, t, u, 'cashier', x);
    const ok = await scoped(u, t, x).then((r) => {
      expect(r.status).toBe(200);
      return r;
    });
    expect(ok.body).toEqual({ branchId: x, role: 'cashier' });
    await scoped(u, t, y).then((r) => {
      expect(r.status).toBe(403);
      return r;
    });
  });

  it('inactive branch: 403 "Branch is inactive" and absent from /me', async () => {
    const t = await newTenant();
    const x = await createBranch(migrator, t, { name: 'X' });
    const y = await createBranch(migrator, t, { name: 'Y' });
    const u = await createUser(migrator, t);
    await assignRole(migrator, t, u, 'admin', x);
    await assignRole(migrator, t, u, 'admin', y);
    await inTx(migrator, t, (c) =>
      c.query("update branches set status = 'inactive' where id = $1", [y]),
    );
    const res = await scoped(u, t, y).then((r) => {
      expect(r.status).toBe(403);
      return r;
    });
    const body = apiErrorSchema.parse(res.body);
    expect(body.code).toBe(ErrorCode.FORBIDDEN);
    expect(body.message).toBe('Branch is inactive');
    expect((await me(u, t)).branches.map((b) => b.id)).toEqual([x]);
  });

  it('branch of another tenant is denied without leaking', async () => {
    const t = await newTenant();
    const other = await newTenant();
    const foreign = await createBranch(migrator, other);
    const o = await createUser(migrator, t);
    await assignRole(migrator, t, o, 'owner');
    const res = await scoped(o, t, foreign).then((r) => {
      expect(r.status).toBe(403);
      return r;
    });
    const unknown = await scoped(o, t, newId()).then((r) => {
      expect(r.status).toBe(403);
      return r;
    });
    expect(res.body.message).toBe(unknown.body.message);
  });

  it('missing or invalid X-Branch-Id on a branch-scoped route is 400', async () => {
    const t = await newTenant();
    const u = await createUser(migrator, t);
    for (const h of [undefined, 'not-a-uuid']) {
      const res = await scoped(u, t, h).then((r) => {
        expect(r.status).toBe(400);
        return r;
      });
      expect(apiErrorSchema.parse(res.body).code).toBe(ErrorCode.VALIDATION_ERROR);
    }
  });
});
