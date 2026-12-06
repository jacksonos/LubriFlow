// Applies SQL migrations from ./drizzle as the migrator role.
// Usage: tsx scripts/migrate.ts <dev|test>
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..');
for (const f of ['.env', '../../.env']) {
  const p = resolve(root, f);
  if (existsSync(p)) process.loadEnvFile(p);
}

const target = process.argv[2];
const varName =
  target === 'test'
    ? 'TEST_DATABASE_MIGRATOR_URL'
    : target === 'dev'
      ? 'DATABASE_MIGRATOR_URL'
      : undefined;
if (!varName) {
  console.error('Usage: migrate.ts <dev|test>');
  process.exit(1);
}
const url = process.env[varName];
if (!url) {
  console.error(`${varName} is not set`);
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: url });
try {
  await migrate(drizzle(pool), { migrationsFolder: resolve(root, 'drizzle') });
  console.log(`Migrations applied (${target}).`);
} finally {
  await pool.end();
}
