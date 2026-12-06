import { z } from 'zod';

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// URL');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Bind address. Explicit IPv4 so 127.0.0.1 (Vite proxy, curl) always works; use :: for IPv6.
  HOST: z.string().min(1).default('0.0.0.0'),
  // Runtime connection (lubriflow_app: DML only, subject to RLS).
  DATABASE_URL: postgresUrl,
  // HS256 signing key for access tokens.
  JWT_SECRET: z.string().min(32),
  // Spec: access tokens live at most 15 minutes.
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(1).max(900).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  // A refresh token reused within this window is accepted (concurrent tabs); later reuse revokes.
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(120).default(20),
  // Browsers accept Secure cookies on http://localhost, so keep true even in dev.
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Login throttling (spec: failed attempts per email and per IP over a sliding window).
  LOGIN_MAX_FAILURES_PER_EMAIL: z.coerce.number().int().min(1).default(5),
  LOGIN_MAX_FAILURES_PER_IP: z.coerce.number().int().min(1).default(20),
  LOGIN_THROTTLE_WINDOW_MINUTES: z.coerce.number().int().min(1).default(15),
  // Operator PIN lockout (spec: 5 consecutive failures lock identification for 15 minutes).
  OPERATOR_PIN_MAX_FAILURES: z.coerce.number().int().min(1).default(5),
  OPERATOR_PIN_LOCK_MINUTES: z.coerce.number().int().min(1).default(15),
  // Express "trust proxy": 'true' | 'false' | hop count | subnet/name list. Needed for a correct
  // client IP (req.ip) behind a reverse proxy; leave false when exposed directly.
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((v): boolean | number | string =>
      v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v,
    ),
  // Migrator role (DDL owner); only needed by db:* scripts.
  DATABASE_MIGRATOR_URL: postgresUrl.optional(),
  // Test database equivalents; required by tests, optional at runtime.
  TEST_DATABASE_URL: postgresUrl.optional(),
  TEST_DATABASE_MIGRATOR_URL: postgresUrl.optional(),
});

export type AppConfig = z.infer<typeof envSchema>;

export function validateEnv(env: Record<string, unknown>): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
