import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Load .env files (apps/api first, then repo root); real env vars win.
for (const f of ['../.env', '../../../.env']) {
  const p = resolve(import.meta.dirname, f);
  if (existsSync(p)) process.loadEnvFile(p);
}
// Tests run against the test database.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Test-only signing key so the suite does not depend on a developer's local .env.
process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789abcdef0123456789';
// Failed logins from the default client IP accumulate in login_attempts across files/runs
// (the app role cannot delete them); keep the per-IP limit out of the way. The throttle
// test assigns its own lower value before createApp.
process.env.LOGIN_MAX_FAILURES_PER_IP ??= '100000';
