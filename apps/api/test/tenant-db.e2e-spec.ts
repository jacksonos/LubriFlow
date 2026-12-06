import 'reflect-metadata';
import {
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  Post,
  Query,
  UseInterceptors,
  type INestApplication,
  type NestMiddleware,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigModule } from '../src/config/config.module.js';
import { DatabaseModule } from '../src/db/database.module.js';
import { newId } from '../src/db/ids.js';
import { RequestContext } from '../src/db/request-context.js';
import { TenantDb } from '../src/db/tenant-db.js';
import { TenantTransactionInterceptor } from '../src/db/tenant-transaction.interceptor.js';
import { HealthController } from '../src/health/health.controller.js';
import { cleanupAll, createBranch, createTenant, migratorPool } from './support/fixtures.js';

@Injectable()
class TestTenantMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    const tenantId = req.header('x-test-tenant');
    RequestContext.run(tenantId ? { tenantId } : {}, () => next());
  }
}

@Controller('t')
@UseInterceptors(TenantTransactionInterceptor)
class TestController {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  @Get('branches')
  async branches() {
    const r = await this.db.current().execute(sql`select name from branches order by name`);
    return r.rows.map((x) => x.name);
  }

  @Post('branches')
  async create(@Query('fail') fail?: string) {
    await this.db
      .current()
      .execute(
        sql`insert into branches (id, tenant_id, name) values (${newId()}, ${RequestContext.get()?.tenantId}, 'Created')`,
      );
    if (fail) throw new Error('boom');
    return { ok: true };
  }
}

@Module({
  imports: [ConfigModule, DatabaseModule],
  controllers: [HealthController, TestController],
})
class TestModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TestTenantMiddleware).forRoutes('*');
  }
}

describe('tenant transaction', () => {
  let app: INestApplication;
  let db: TenantDb;
  let migrator: pg.Pool;
  const tenants: string[] = [];

  const seed = async (name: string): Promise<string> => {
    const id = await createTenant(migrator, { legalName: 'Tx Test' });
    tenants.push(id);
    await createBranch(migrator, id, { name });
    return id;
  };

  const names = async (tenantId: string) =>
    db.runInTenant(tenantId, async (tx) => {
      const r = await tx.execute(sql`select name from branches order by name`);
      return r.rows.map((x) => x.name);
    });

  let A: string;
  let B: string;

  beforeAll(async () => {
    migrator = migratorPool();
    A = await seed('A-branch');
    B = await seed('B-branch');
    app = await NestFactory.create(TestModule, { logger: ['error'] });
    app.setGlobalPrefix('api/v1');
    await app.init();
    db = app.get(TenantDb);
  });

  afterAll(async () => {
    await app?.close();
    if (migrator) {
      await cleanupAll(migrator, tenants);
      await migrator.end();
    }
  });

  it('isolates concurrent transactions of different tenants', async () => {
    const run = (t: string) =>
      db.runInTenant(t, async (tx) => {
        await tx.execute(sql`select pg_sleep(0.2)`);
        const r = await tx.execute(sql`select name from branches`);
        await tx.execute(sql`select pg_sleep(0.1)`);
        const r2 = await tx.execute(sql`select current_setting('app.tenant_id') as t`);
        return { names: r.rows.map((x) => x.name), t: r2.rows[0]?.t };
      });
    const [ra, rb] = await Promise.all([run(A), run(B)]);
    expect(ra).toEqual({ names: ['A-branch'], t: A });
    expect(rb).toEqual({ names: ['B-branch'], t: B });
  });

  it('rolls back on error and rethrows', async () => {
    await expect(
      db.runInTenant(A, async (tx) => {
        await tx.execute(
          sql`insert into branches (id, tenant_id, name) values (${newId()}, ${A}, 'Ghost')`,
        );
        throw new Error('fail');
      }),
    ).rejects.toThrow('fail');
    expect(await names(A)).toEqual(['A-branch']);
  });

  it('rejects non-UUID tenant ids', async () => {
    await expect(db.runInTenant("x'; drop table branches;--", async () => 1)).rejects.toThrow(
      'Invalid tenant id',
    );
  });

  it('accessor throws outside a tenant transaction', async () => {
    expect(() => db.current()).toThrow(/No active tenant transaction/);
    await RequestContext.run({ tenantId: A }, async () => {
      expect(() => db.current()).toThrow(/No active tenant transaction/);
    });
    await db.runInTenant(A, async () => {
      expect(() => db.current()).not.toThrow();
    });
  });

  it('HTTP: interceptor scopes handler to the context tenant', async () => {
    const a = await request(app.getHttpServer())
      .get('/api/v1/t/branches')
      .set('x-test-tenant', A)
      .expect(200);
    expect(a.body).toEqual(['A-branch']);
    const b = await request(app.getHttpServer())
      .get('/api/v1/t/branches')
      .set('x-test-tenant', B)
      .expect(200);
    expect(b.body).toEqual(['B-branch']);
  });

  it('HTTP: handler error rolls back, success commits', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/t/branches?fail=1')
      .set('x-test-tenant', A)
      .expect(500);
    expect(await names(A)).toEqual(['A-branch']);
    await request(app.getHttpServer())
      .post('/api/v1/t/branches')
      .set('x-test-tenant', A)
      .expect(201);
    expect(await names(A)).toEqual(['A-branch', 'Created']);
  });

  it('HTTP: no tenant means no transaction; handler data access throws', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    await request(app.getHttpServer()).get('/api/v1/t/branches').expect(500);
  });
});
