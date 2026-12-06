import 'reflect-metadata';
import { Controller, Get, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { BRANCH_ID_HEADER } from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import { BranchScoped } from '../src/access/branch-scoped.decorator.js';
import { Roles } from '../src/access/roles.decorator.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { SharedDeviceAllowed } from '../src/auth/shared-device-allowed.decorator.js';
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

@Controller('sdt')
class SharedDeviceTestController {
  /** Stands in for the operator routes task 6.4 adds. */
  @SharedDeviceAllowed()
  @BranchScoped()
  @Roles('owner', 'admin')
  @Get('allowed')
  allowed() {
    return { ok: true };
  }

  @BranchScoped()
  @Roles('owner', 'admin')
  @Get('unmarked')
  unmarked() {
    return { ok: true };
  }
}

@Module({ imports: [AppModule], controllers: [SharedDeviceTestController] })
class TestModule {}

describe('shared device token is pinned to its branch', () => {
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

  it('only the session branch is accepted; user tokens may pick either', async () => {
    const t = await createTenant(migrator);
    tenants.push(t);
    const a = await createBranch(migrator, t, { name: 'A' });
    const b = await createBranch(migrator, t, { name: 'B' });
    const owner = await createUser(migrator, t);
    await assignRole(migrator, t, owner, 'owner');
    const device = await tokens.sign({
      sub: owner,
      tid: t,
      sid: newId(),
      scope: 'shared_device',
      bid: a,
    });
    const user = await tokens.sign({ sub: owner, tid: t, sid: newId(), scope: 'user' });
    const get = (path: string, token: string, branch: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/sdt/${path}`)
        .set('Authorization', `Bearer ${token}`)
        .set(BRANCH_ID_HEADER, branch);

    await get('allowed', device, a).expect(200);
    await get('allowed', device, b).expect(403);
    await get('unmarked', device, a).expect(403);
    await get('allowed', user, b).expect(200);
    await get('unmarked', user, a).expect(200);
  });
});
