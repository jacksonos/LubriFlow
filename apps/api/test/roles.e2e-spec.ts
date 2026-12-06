import 'reflect-metadata';
import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, NestFactory, Reflector } from '@nestjs/core';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, BRANCH_ID_HEADER, ErrorCode } from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import { BranchScoped } from '../src/access/branch-scoped.decorator.js';
import { Roles, ROLES_KEY } from '../src/access/roles.decorator.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { IS_PUBLIC_KEY } from '../src/auth/public.decorator.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import { newId } from '../src/db/ids.js';
import {
  assignRole,
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  migratorPool,
} from './support/fixtures.js';

@Controller('rt')
class RolesTestController {
  /** Stands in for user creation. */
  @BranchScoped()
  @Roles('owner', 'admin')
  @Get('users')
  users() {
    return { ok: true };
  }

  @Roles('owner')
  @Get('tenant-level')
  tenantLevel() {
    return { ok: true };
  }

  /** Admin listed but not branch-scoped: still owner-only (no tenant-wide admin authority). */
  @Roles('admin')
  @Get('tenant-admin')
  tenantAdmin() {
    return { ok: true };
  }

  @Get('open')
  open() {
    return { ok: true };
  }
}

@Module({ imports: [AppModule], controllers: [RolesTestController] })
class TestModule {}

/** Real AppModule only (no test controllers), plus discovery for the scan. */
@Module({ imports: [AppModule, DiscoveryModule] })
class ScanModule {}

/** Authenticated routes that intentionally have no @Roles. */
const NO_ROLES_ALLOWLIST = new Set([
  'GET /me',
  'POST /auth/logout',
  // Authorized by the owner/admin password in the body (see AuthController).
  'POST /auth/shared-device/exit',
  // Authorized by device scope: the controller requires a 'shared_device' token (403 otherwise),
  // pinned to its branch by BranchContextInterceptor; operators are identified by PIN, not role.
  'GET /operator-auth/operators',
  'POST /operator-auth/identify',
]);

describe('access control: operations are authorized by role', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];

  const call = async (path: string, userId: string, tid: string, branchId?: string) => {
    const r = request(app.getHttpServer())
      .get(`/api/v1/rt/${path}`)
      .set('Authorization', `Bearer ${await tokens.sign({ sub: userId, tid, sid: newId() })}`);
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

  const setup = async () => {
    const t = await createTenant(migrator, { tradeName: 'Trade' });
    tenants.push(t);
    const branch = await createBranch(migrator, t);
    const owner = await createUser(migrator, t);
    await assignRole(migrator, t, owner, 'owner');
    const admin = await createUser(migrator, t);
    await assignRole(migrator, t, admin, 'admin', branch);
    const cashier = await createUser(migrator, t);
    await assignRole(migrator, t, cashier, 'cashier', branch);
    return { t, branch, owner, admin, cashier };
  };

  it('Cashier cannot manage users', async () => {
    const { t, branch, owner, admin, cashier } = await setup();
    const denied = await call('users', cashier, t, branch);
    expect(denied.status).toBe(403);
    expect(denied.body.statusCode).toBe(403);
    expect(apiErrorSchema.parse(denied.body).code).toBe(ErrorCode.FORBIDDEN);
    expect(denied.body.message).toBe('Insufficient role');
    expect((await call('users', admin, t, branch)).status).toBe(200);
    // Owner has no explicit row for this branch; covered by the tenant-wide owner role.
    expect((await call('users', owner, t, branch)).status).toBe(200);
  });

  it('non-branch-scoped @Roles is owner-only', async () => {
    const { t, owner, admin } = await setup();
    expect((await call('tenant-level', owner, t)).status).toBe(200);
    const denied = await call('tenant-level', admin, t);
    expect(denied.status).toBe(403);
    expect(apiErrorSchema.parse(denied.body).code).toBe(ErrorCode.FORBIDDEN);
    expect((await call('tenant-admin', admin, t)).status).toBe(403);
    expect((await call('tenant-admin', owner, t)).status).toBe(403);
  });

  it('route without @Roles is open to any authenticated user', async () => {
    const { t, cashier } = await setup();
    expect((await call('open', cashier, t)).status).toBe(200);
    const anon = await request(app.getHttpServer()).get('/api/v1/rt/open');
    expect(anon.status).toBe(401);
  });
});

describe('every business route declares @Roles', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Real AppModule only: no test-only controllers.
    app = await NestFactory.create(ScanModule, { logger: ['error'] });
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });

  it('non-@Public routes outside the allowlist have @Roles', () => {
    const reflector = app.get(Reflector);
    const missing: string[] = [];
    let scanned = 0;
    for (const w of app.get(DiscoveryService).getControllers()) {
      const instance = w.instance as object | null;
      if (!instance || !w.metatype) continue;
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      const base = String(Reflect.getMetadata('path', w.metatype) ?? '');
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const path = Reflect.getMetadata('path', handler) as string | undefined;
        const method = Reflect.getMetadata('method', handler) as number | undefined;
        if (path === undefined || method === undefined) continue;
        scanned++;
        const targets = [handler, w.metatype];
        if (reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) continue;
        const verb = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD'][method];
        const route = `${verb} /${[base, path === '/' ? '' : path]
          .map((p) => p.replace(/^\/|\/$/g, ''))
          .filter(Boolean)
          .join('/')}`;
        if (NO_ROLES_ALLOWLIST.has(route)) continue;
        if (!reflector.getAllAndOverride(ROLES_KEY, targets)) missing.push(route);
      }
    }
    expect(scanned).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
