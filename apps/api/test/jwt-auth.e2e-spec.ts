import 'reflect-metadata';
import { Controller, Get, Inject, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { SignJWT } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema, ErrorCode } from '@lubriflow/shared';
import { AppModule } from '../src/app.module.js';
import { AccessTokenService } from '../src/auth/access-token.service.js';
import { CurrentUser, type AuthUser } from '../src/auth/current-user.decorator.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import { TenantDb } from '../src/db/tenant-db.js';
import {
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  migratorPool,
} from './support/fixtures.js';
import { newId } from '../src/db/ids.js';

// Test-only protected routes (no @Public): exercise the global guard and tenant interceptor.
@Controller('guarded')
class GuardedTestController {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  @Get('branches')
  async branches() {
    const r = await this.db.current().execute(sql`select name from branches order by name`);
    return r.rows.map((x) => x.name);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}

@Module({ imports: [AppModule], controllers: [GuardedTestController] })
class TestModule {}

describe('global JWT guard', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  let tokens: AccessTokenService;
  const tenants: string[] = [];
  let A: string;
  let B: string;
  let userA: string;
  let userB: string;

  const get = (path: string, token?: string) => {
    const r = request(app.getHttpServer()).get(`/api/v1${path}`);
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };
  const expectUnauthenticated = (res: request.Response) => {
    expect(res.status).toBe(401);
    const body = apiErrorSchema.parse(res.body);
    expect(body.code).toBe(ErrorCode.UNAUTHENTICATED);
    return body;
  };
  beforeAll(async () => {
    migrator = migratorPool();
    A = await createTenant(migrator);
    B = await createTenant(migrator);
    tenants.push(A, B);
    userA = await createUser(migrator, A);
    userB = await createUser(migrator, B);
    await createBranch(migrator, A, { name: 'A-1' });
    await createBranch(migrator, A, { name: 'A-2' });
    await createBranch(migrator, B, { name: 'B-1' });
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

  it('keeps @Public routes open', async () => {
    await get('/health').expect(200);
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'x@example.com', password: 'nope-nope-nope' });
    expect(res.body.code).not.toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('denies a protected route without Authorization header', async () => {
    expectUnauthenticated(await get('/guarded/me'));
  });

  it('denies malformed Authorization headers and garbage tokens', async () => {
    expectUnauthenticated(await get('/guarded/me').set('Authorization', 'Basic abc'));
    expectUnauthenticated(await get('/guarded/me', 'not-a-jwt'));
  });

  it('Expired access token: rejects with 401 UNAUTHENTICATED', async () => {
    const expired = await new SignJWT({ tid: A, sid: newId() })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userA)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));
    const a = expectUnauthenticated(await get('/guarded/branches', expired));
    const b = expectUnauthenticated(await get('/guarded/me'));
    expect(a.message).toBe(b.message);
  });

  it('rejects a bad signature', async () => {
    const forged = await new SignJWT({ tid: A, sid: newId() })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userA)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('another-secret-another-secret-another-secret'));
    expectUnauthenticated(await get('/guarded/me', forged));
  });

  it('rejects a token whose tid was tampered with', async () => {
    const token = await tokens.sign({ sub: userA, tid: A, sid: newId() });
    const [h, p, s] = token.split('.');
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString());
    payload.tid = B;
    const tampered = [h, Buffer.from(JSON.stringify(payload)).toString('base64url'), s].join('.');
    expectUnauthenticated(await get('/guarded/branches', tampered));
  });

  it('CurrentUser exposes userId, tenantId, sessionId', async () => {
    const sid = newId();
    const res = await get('/guarded/me', await tokens.sign({ sub: userA, tid: A, sid })).expect(
      200,
    );
    expect(res.body).toEqual({ userId: userA, tenantId: A, sessionId: sid });
  });

  it('exposes the scope claim (shared_device enforcement is covered in shared-device specs)', async () => {
    const sid = newId();
    const token = await tokens.sign({ sub: userA, tid: A, sid, scope: 'user' });
    const res = await get('/guarded/me', token).expect(200);
    expect(res.body.scope).toBe('user');
  });

  it('Session carries tenant context: each token sees only its own tenant', async () => {
    const ta = await tokens.sign({ sub: userA, tid: A, sid: newId() });
    const tb = await tokens.sign({ sub: userB, tid: B, sid: newId() });
    const [ra, rb] = await Promise.all([
      get('/guarded/branches', ta).expect(200),
      get('/guarded/branches', tb).expect(200),
    ]);
    expect(ra.body).toEqual(['A-1', 'A-2']);
    expect(rb.body).toEqual(['B-1']);
  });
});
