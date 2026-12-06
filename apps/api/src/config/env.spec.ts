import { describe, expect, it } from 'vitest';
import { validateEnv } from './env.js';

const dbUrl = 'postgres://u:p@localhost:5432/db';
const jwtSecret = 'x'.repeat(32);

describe('validateEnv', () => {
  it('requires DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL/);
  });
  it('applies defaults', () => {
    expect(validateEnv({ DATABASE_URL: dbUrl, JWT_SECRET: jwtSecret })).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      HOST: '0.0.0.0',
      DATABASE_URL: dbUrl,
      JWT_SECRET: jwtSecret,
      ACCESS_TOKEN_TTL_SECONDS: 900,
      REFRESH_TOKEN_TTL_DAYS: 30,
      REFRESH_REUSE_GRACE_SECONDS: 20,
      COOKIE_SECURE: true,
      LOGIN_MAX_FAILURES_PER_EMAIL: 5,
      LOGIN_MAX_FAILURES_PER_IP: 20,
      LOGIN_THROTTLE_WINDOW_MINUTES: 15,
      OPERATOR_PIN_MAX_FAILURES: 5,
      OPERATOR_PIN_LOCK_MINUTES: 15,
      TRUST_PROXY: false,
    });
  });
  it('coerces PORT', () => {
    expect(validateEnv({ PORT: '4000', DATABASE_URL: dbUrl, JWT_SECRET: jwtSecret }).PORT).toBe(
      4000,
    );
  });
  it('fails with a clear message', () => {
    expect(() =>
      validateEnv({ NODE_ENV: 'nope', DATABASE_URL: dbUrl, JWT_SECRET: jwtSecret }),
    ).toThrow(/Invalid environment configuration/);
  });
  it('rejects a short JWT_SECRET and a TTL above 15 minutes', () => {
    expect(() => validateEnv({ DATABASE_URL: dbUrl, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(() =>
      validateEnv({ DATABASE_URL: dbUrl, JWT_SECRET: jwtSecret, ACCESS_TOKEN_TTL_SECONDS: '901' }),
    ).toThrow(/ACCESS_TOKEN_TTL_SECONDS/);
  });
  it('bounds REFRESH_REUSE_GRACE_SECONDS to 120', () => {
    const base = { DATABASE_URL: dbUrl, JWT_SECRET: jwtSecret };
    expect(validateEnv({ ...base, REFRESH_REUSE_GRACE_SECONDS: '120' })).toMatchObject({
      REFRESH_REUSE_GRACE_SECONDS: 120,
    });
    expect(() => validateEnv({ ...base, REFRESH_REUSE_GRACE_SECONDS: '121' })).toThrow(
      /REFRESH_REUSE_GRACE_SECONDS/,
    );
  });
});
