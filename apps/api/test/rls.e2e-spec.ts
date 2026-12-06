import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/db/ids.js';
import {
  appPool,
  assignRole,
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  inTx as inTxOn,
  migratorPool,
  randomRuc as ruc,
} from './support/fixtures.js';

interface Fixture {
  tenantId: string;
  branchId: string;
  userId: string;
}

describe('row level security (as lubriflow_app)', () => {
  let app: pg.Pool;
  let migrator: pg.Pool;
  let A: Fixture;
  let B: Fixture;
  const tenantIds: string[] = [];

  /** Run fn in a transaction on the app role, optionally with tenant context. */
  const inTx = <T>(tenantId: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> =>
    inTxOn(app, tenantId, fn);

  const seed = async (): Promise<Fixture> => {
    const tenantId = await createTenant(migrator, { legalName: 'Rls Test' });
    tenantIds.push(tenantId);
    const branchId = await createBranch(migrator, tenantId);
    const userId = await createUser(migrator, tenantId);
    await assignRole(migrator, tenantId, userId, 'owner');
    return { tenantId, branchId, userId };
  };

  beforeAll(async () => {
    // max 1 connection so successive transactions reuse the same pooled connection.
    app = appPool(1);
    migrator = migratorPool();
    A = await seed();
    B = await seed();
  });

  afterAll(async () => {
    if (migrator) {
      await cleanupAll(migrator, tenantIds);
      await migrator.end();
    }
    await app?.end();
  });

  const tables = ['branches', 'users', 'user_roles', 'tenants'] as const;
  const idCol = {
    branches: 'tenant_id',
    users: 'tenant_id',
    user_roles: 'tenant_id',
    tenants: 'id',
  };

  it('(a) with context A returns only A rows, even without WHERE', async () => {
    for (const t of tables) {
      const { rows } = await inTx(A.tenantId, (c) => c.query(`select * from ${t}`));
      expect(rows.length, t).toBeGreaterThan(0);
      for (const r of rows) expect(r[idCol[t]], t).toBe(A.tenantId);
    }
    const { rows } = await inTx(A.tenantId, (c) =>
      c.query('select id from branches where id = $1', [B.branchId]),
    );
    expect(rows).toHaveLength(0);
  });

  it('(b) with no context returns zero rows and rejects inserts', async () => {
    for (const t of tables) {
      const { rows } = await inTx(null, (c) => c.query(`select * from ${t}`));
      expect(rows, t).toHaveLength(0);
    }
    await expect(
      inTx(null, (c) =>
        c.query('insert into branches (id, tenant_id, name) values ($1, $2, $3)', [
          newId(),
          A.tenantId,
          'x',
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('(c) rejects writes targeting another tenant', async () => {
    await expect(
      inTx(A.tenantId, (c) =>
        c.query('insert into branches (id, tenant_id, name) values ($1, $2, $3)', [
          newId(),
          B.tenantId,
          'x',
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      inTx(A.tenantId, (c) =>
        c.query('update branches set tenant_id = $1 where id = $2', [B.tenantId, A.branchId]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('(d) app role cannot insert or delete tenants', async () => {
    await expect(
      inTx(A.tenantId, (c) =>
        c.query('insert into tenants (id, legal_name, trade_name, ruc) values ($1, $2, $2, $3)', [
          newId(),
          'x',
          ruc(),
        ]),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      inTx(A.tenantId, (c) => c.query('delete from tenants where id = $1', [A.tenantId])),
    ).rejects.toThrow(/permission denied/);
  });

  it('(e) no leak after SET LOCAL commits on the same pooled connection', async () => {
    const pid = await inTx(A.tenantId, async (c) => {
      const r = await c.query('select pg_backend_pid() as pid');
      return r.rows[0].pid as number;
    });
    await inTx(null, async (c) => {
      expect((await c.query('select pg_backend_pid() as pid')).rows[0].pid).toBe(pid);
      for (const t of tables) {
        const { rows } = await c.query(`select * from ${t}`);
        expect(rows, t).toHaveLength(0);
      }
    });
  });

  it('(f) app_current_tenant_id() has no SET clause so it can be inlined', async () => {
    const { rows } = await inTx(null, (c) =>
      c.query(
        "select proconfig from pg_proc where proname = 'app_current_tenant_id' and pronamespace = 'public'::regnamespace",
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].proconfig).toBeNull();
    // Still executable by the app role and still NULL without context.
    const r = await inTx(null, (c) => c.query('select app_current_tenant_id() as t'));
    expect(r.rows[0].t).toBeNull();
  });

  it('(g) refresh token cannot reference a session of another tenant', async () => {
    const sessionId = newId();
    await inTxOn(migrator, A.tenantId, (c) =>
      c.query(
        "insert into auth_sessions (id, tenant_id, user_id, kind) values ($1, $2, $3, 'user')",
        [sessionId, A.tenantId, A.userId],
      ),
    );
    const insert = (tenantId: string) =>
      inTxOn(migrator, tenantId, (c) =>
        c.query(
          "insert into refresh_tokens (id, tenant_id, session_id, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '1 day')",
          [newId(), tenantId, sessionId, `h-${newId()}`],
        ),
      );
    await expect(insert(B.tenantId)).rejects.toThrow(/refresh_tokens_session_fk/);
    await expect(insert(A.tenantId)).resolves.toBeDefined();
  });
});
