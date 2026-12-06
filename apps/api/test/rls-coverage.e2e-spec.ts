import type pg from 'pg';
import { newId } from '../src/db/ids.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appPool,
  assignRole,
  cleanupAll,
  createBranch,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

interface TableInfo {
  name: string;
  tenantCol: 'tenant_id' | 'id';
  rls: boolean;
  forced: boolean;
  policies: string[];
}

describe('RLS coverage guard (every tenant-scoped table)', () => {
  let app: pg.Pool;
  let migrator: pg.Pool;
  let tables: TableInfo[] = [];
  const tenantIds: string[] = [];
  let A: string;
  let B: string;

  beforeAll(async () => {
    app = appPool(1);
    migrator = migratorPool();

    const { rows } = await migrator.query<{
      name: string;
      has_tenant_id: boolean;
      rls: boolean;
      forced: boolean;
    }>(`
      select c.relname as name,
             exists (select 1 from information_schema.columns col
                     where col.table_schema = 'public' and col.table_name = c.relname
                       and col.column_name = 'tenant_id') as has_tenant_id,
             c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname`);
    const policies = await migrator.query<{ tablename: string; expr: string }>(
      `select tablename, coalesce(qual, '') || ' ' || coalesce(with_check, '') as expr
       from pg_policies where schemaname = 'public'`,
    );
    tables = rows
      .filter((r) => r.has_tenant_id || r.name === 'tenants')
      .map((r) => ({
        name: r.name,
        tenantCol: r.name === 'tenants' ? 'id' : 'tenant_id',
        rls: r.rls,
        forced: r.forced,
        policies: policies.rows.filter((p) => p.tablename === r.name).map((p) => p.expr),
      }));

    A = await createTenant(migrator);
    B = await createTenant(migrator);
    tenantIds.push(A, B);
    for (const t of [A, B]) {
      const branch = await createBranch(migrator, t);
      const user = await createUser(migrator, t);
      await assignRole(migrator, t, user, 'owner');
      await assignRole(migrator, t, user, 'washer', branch);
      const sid = newId();
      await inTx(migrator, t, async (c) => {
        await c.query(
          "insert into auth_sessions (id, tenant_id, user_id, kind) values ($1, $2, $3, 'user')",
          [sid, t, user],
        );
        await c.query(
          "insert into refresh_tokens (id, tenant_id, session_id, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '1 day')",
          [newId(), t, sid, `hash-${sid}`],
        );
        await c.query(
          "insert into operator_assertions (jti, tenant_id, user_id, device_session_id, expires_at) values ($1, $2, $3, $4, now() + interval '60 seconds')",
          [newId(), t, user, sid],
        );
      });
    }
  });

  afterAll(async () => {
    if (migrator) {
      await cleanupAll(migrator, tenantIds);
      await migrator.end();
    }
    await app?.end();
  });

  it('discovers the known tenancy tables', () => {
    const names = tables.map((t) => t.name);
    for (const n of [
      'tenants',
      'branches',
      'users',
      'user_roles',
      'auth_sessions',
      'refresh_tokens',
      'operator_assertions',
    ])
      expect(names).toContain(n);
  });

  it('every tenant-scoped table has RLS enabled and forced', () => {
    const bad = tables.filter((t) => !t.rls || !t.forced).map((t) => t.name);
    expect(bad, `Tables missing ENABLE/FORCE ROW LEVEL SECURITY: ${bad.join(', ')}`).toEqual([]);
  });

  it('every tenant-scoped table has a policy using app_current_tenant_id()', () => {
    const bad = tables
      .filter((t) => !t.policies.some((p) => p.includes('app_current_tenant_id()')))
      .map((t) => t.name);
    expect(bad, `Tables without an app_current_tenant_id() policy: ${bad.join(', ')}`).toEqual([]);
  });

  it('policies reference the tenant column (tenant_id, or id for tenants)', () => {
    const bad = tables
      .filter((t) => !t.policies.some((p) => new RegExp(`\\b${t.tenantCol}\\b`).test(p)))
      .map((t) => t.name);
    expect(bad, `Tables whose policies ignore the tenant column: ${bad.join(', ')}`).toEqual([]);
  });

  it('lubriflow_app has no BYPASSRLS and is not superuser', async () => {
    const { rows } = await migrator.query(
      "select rolbypassrls, rolsuper from pg_roles where rolname = 'lubriflow_app'",
    );
    expect(rows).toEqual([{ rolbypassrls: false, rolsuper: false }]);
  });

  it('behavioural: with tenant A context, no rows of tenant B are visible in any table', async () => {
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) {
      const { rows } = await inTx(app, A, (c) =>
        c.query(`select count(*)::int as n from "${t.name}" where ${t.tenantCol} = $1`, [B]),
      );
      expect(rows[0].n, `${t.name} leaked tenant B rows to tenant A`).toBe(0);
      // Sanity: seeded tables must show A's own rows, so a zero above is meaningful.
      if (
        [
          'branches',
          'users',
          'user_roles',
          'tenants',
          'auth_sessions',
          'refresh_tokens',
          'operator_assertions',
        ].includes(t.name)
      ) {
        const own = await inTx(app, A, (c) =>
          c.query(`select count(*)::int as n from "${t.name}" where ${t.tenantCol} = $1`, [A]),
        );
        expect(own.rows[0].n, `${t.name} hides tenant A's own rows`).toBeGreaterThan(0);
      }
    }
  });
});
