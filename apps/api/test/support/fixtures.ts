import pg from 'pg';
import { newId } from '../../src/db/ids.js';

/** Pool for the runtime role (lubriflow_app, subject to RLS). */
export function appPool(max?: number): pg.Pool {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL must be set; DB tests cannot be skipped');
  return new pg.Pool({ connectionString: url, ...(max ? { max } : {}) });
}

/** Pool for the migrator role (table owner, used to seed fixtures). */
export function migratorPool(): pg.Pool {
  const url = process.env.TEST_DATABASE_MIGRATOR_URL;
  if (!url) throw new Error('TEST_DATABASE_MIGRATOR_URL must be set; DB tests cannot be skipped');
  return new pg.Pool({ connectionString: url });
}

/** Run fn in a transaction on one connection, with app.tenant_id set when given. */
export async function inTx<T>(
  pool: pg.Pool,
  tenantId: string | null,
  fn: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    if (tenantId) await c.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

/** Random valid-format 11-digit RUC (starts with 20), unique enough per run. */
export const randomRuc = (): string => String(20000000000 + Math.floor(Math.random() * 1e9));

export async function createTenant(
  migrator: pg.Pool,
  overrides: { legalName?: string; tradeName?: string; ruc?: string } = {},
): Promise<string> {
  const id = newId();
  const legal = overrides.legalName ?? 'Test Legal SAC';
  await migrator.query(
    'insert into tenants (id, legal_name, trade_name, ruc) values ($1, $2, $3, $4)',
    [id, legal, overrides.tradeName ?? legal, overrides.ruc ?? randomRuc()],
  );
  return id;
}

export async function createBranch(
  migrator: pg.Pool,
  tenantId: string,
  overrides: { name?: string } = {},
): Promise<string> {
  const id = newId();
  await inTx(migrator, tenantId, (c) =>
    c.query('insert into branches (id, tenant_id, name) values ($1, $2, $3)', [
      id,
      tenantId,
      overrides.name ?? 'Main',
    ]),
  );
  return id;
}

/** Email is lowercased; pass `email: null` for a user without email. */
export async function createUser(
  migrator: pg.Pool,
  tenantId: string,
  overrides: { name?: string; email?: string | null } = {},
): Promise<string> {
  const id = newId();
  const email =
    overrides.email === undefined ? `u-${id}@example.com` : overrides.email?.toLowerCase();
  await inTx(migrator, tenantId, (c) =>
    c.query('insert into users (id, tenant_id, name, email) values ($1, $2, $3, $4)', [
      id,
      tenantId,
      overrides.name ?? 'U',
      email,
    ]),
  );
  return id;
}

export async function assignRole(
  migrator: pg.Pool,
  tenantId: string,
  userId: string,
  role: string,
  branchId?: string,
): Promise<string> {
  const id = newId();
  await inTx(migrator, tenantId, (c) =>
    c.query(
      'insert into user_roles (id, tenant_id, user_id, branch_id, role) values ($1, $2, $3, $4, $5)',
      [id, tenantId, userId, branchId ?? null, role],
    ),
  );
  return id;
}

export async function cleanupTenant(migrator: pg.Pool, tenantId: string): Promise<void> {
  // login_attempts is not tenant-scoped (no RLS); clear attempts for this tenant's user emails.
  await inTx(migrator, tenantId, (c) =>
    c.query(
      'delete from login_attempts where email in (select email from users where tenant_id = $1 and email is not null)',
      [tenantId],
    ),
  );
  await inTx(migrator, tenantId, async (c) => {
    await c.query('delete from operator_assertions where tenant_id = $1', [tenantId]);
    await c.query('delete from refresh_tokens where tenant_id = $1', [tenantId]);
    await c.query('delete from auth_sessions where tenant_id = $1', [tenantId]);
    await c.query('delete from user_roles where tenant_id = $1', [tenantId]);
    await c.query('delete from users where tenant_id = $1', [tenantId]);
    await c.query('delete from branches where tenant_id = $1', [tenantId]);
    await c.query('delete from tenants where id = $1', [tenantId]);
  });
}

export async function cleanupAll(migrator: pg.Pool, tenantIds: string[]): Promise<void> {
  for (const id of tenantIds.splice(0)) await cleanupTenant(migrator, id);
}
