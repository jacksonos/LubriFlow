import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apiErrorSchema } from '@lubriflow/shared';
import { createApp } from '../src/app.js';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { newId } from '../src/db/ids.js';
import { cleanupAll, createTenant, createUser, inTx, migratorPool } from './support/fixtures.js';

const PASSWORD = 'correct horse battery';
const ENV_KEYS = ['TRUST_PROXY', 'LOGIN_MAX_FAILURES_PER_IP'] as const;

describe('login throttling', () => {
  let app: INestApplication;
  let migrator: pg.Pool;
  const tenants: string[] = [];
  let tenantId: string;
  const saved: Record<string, string | undefined> = {};

  // Unique client IP per call so tests do not share IP counters (TRUST_PROXY=true).
  // 24 random bits: login_attempts persist across runs, so a counter-based IP
  // could collide with failures recorded by a previous run in the window.
  const freshIp = () => {
    const [a, b, c] = randomBytes(3);
    return `10.${a}.${b}.${c}`;
  };

  const login = (email: string, password: string, ip: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password });

  const newUser = async (): Promise<string> => {
    const id = await createUser(migrator, tenantId);
    const r = await inTx(migrator, tenantId, async (c) => {
      await c.query('update users set password_hash = $1 where id = $2', [hash, id]);
      return c.query<{ email: string }>('select email from users where id = $1', [id]);
    });
    return r.rows[0]!.email;
  };
  let hash: string;

  beforeAll(async () => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    process.env.TRUST_PROXY = 'true';
    process.env.LOGIN_MAX_FAILURES_PER_IP = '4';
    app = await createApp();
    await app.init();
    migrator = migratorPool();
    hash = await app.get(PasswordHasher).hash(PASSWORD);
    tenantId = await createTenant(migrator);
    tenants.push(tenantId);
  });

  afterAll(async () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await cleanupAll(migrator, tenants);
    await migrator.end();
    await app.close();
  });

  it('Too many failures are throttled', async () => {
    const email = await newUser();
    // Distinct IPs keep the (small) IP limit out of the way; only the email limit applies.
    for (let i = 0; i < 5; i++) await login(email, 'wrong password!', freshIp()).expect(401);
    const res = await login(email, PASSWORD, freshIp()).expect(429);
    expect(apiErrorSchema.parse(res.body).code).toBe('RATE_LIMITED');
    const retry = Number(res.headers['retry-after']);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(15 * 60);
    expect(res.headers['set-cookie']).toBeUndefined();

    // The throttled attempt is not recorded as a new failure.
    const r = await migrator.query(
      'select count(*)::int as n from login_attempts where email = $1 and succeeded = false',
      [email],
    );
    expect(r.rows[0].n).toBe(5);
  });

  it('throttles per email: another email from the same IP still works', async () => {
    const a = await newUser();
    const b = await newUser();
    const ip = freshIp();
    // 3 failures from this IP for a, below the IP limit (4) but a is not yet at its own limit.
    for (let i = 0; i < 3; i++) await login(a, 'wrong password!', ip).expect(401);
    await login(b, PASSWORD, ip).expect(200);
    // Push a over its email limit from other IPs.
    for (let i = 0; i < 2; i++) await login(a, 'wrong password!', freshIp()).expect(401);
    await login(a, PASSWORD, freshIp()).expect(429);
    await login(b, PASSWORD, ip).expect(200);
  });

  it('throttles per IP across different emails', async () => {
    const ip = freshIp();
    for (let i = 0; i < 4; i++) await login(`nobody-${newId()}@example.com`, 'x', ip).expect(401);
    const email = await newUser();
    const res = await login(email, PASSWORD, ip).expect(429);
    expect(apiErrorSchema.parse(res.body).code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    // A different IP is unaffected.
    await login(email, PASSWORD, freshIp()).expect(200);
  });

  it('does not count attempts older than the window', async () => {
    const email = await newUser();
    for (let i = 0; i < 5; i++) {
      await migrator.query(
        "insert into login_attempts (id, email, ip, succeeded, attempted_at) values ($1, $2, $3, false, now() - interval '16 minutes')",
        [newId(), email, freshIp()],
      );
    }
    await login(email, PASSWORD, freshIp()).expect(200);
  });
});
