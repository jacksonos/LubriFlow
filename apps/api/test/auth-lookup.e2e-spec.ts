import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../src/db/ids.js';
import {
  appPool,
  cleanupAll,
  createTenant,
  createUser,
  inTx,
  migratorPool,
} from './support/fixtures.js';

describe('auth lookup functions and auth tables RLS', () => {
  let app: pg.Pool;
  let migrator: pg.Pool;
  const tenantIds: string[] = [];
  let tenant: string;
  let userId: string;
  let email: string;
  let sessionId: string;
  let tokenId: string;
  const tokenHash = `hash-${newId()}`;

  beforeAll(async () => {
    app = appPool(1);
    migrator = migratorPool();
    tenant = await createTenant(migrator);
    tenantIds.push(tenant);
    email = `Login-${newId()}@Example.com`;
    userId = await createUser(migrator, tenant, { email });
    sessionId = newId();
    tokenId = newId();
    await inTx(migrator, tenant, async (c) => {
      await c.query(
        "insert into auth_sessions (id, tenant_id, user_id, kind) values ($1, $2, $3, 'user')",
        [sessionId, tenant, userId],
      );
      await c.query(
        "insert into refresh_tokens (id, tenant_id, session_id, token_hash, expires_at) values ($1, $2, $3, $4, now() + interval '1 day')",
        [tokenId, tenant, sessionId, tokenHash],
      );
    });
  });

  afterAll(async () => {
    if (migrator) {
      await cleanupAll(migrator, tenantIds);
      await migrator.end();
    }
    await app?.end();
  });

  it('auth_lookup_user returns only the documented columns, case-insensitively, without context', async () => {
    const { rows } = await inTx(app, null, (c) =>
      c.query('select * from auth_lookup_user($1)', [email.toUpperCase()]),
    );
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['id', 'password_hash', 'status', 'tenant_id']);
    expect(rows[0]).toMatchObject({ id: userId, tenant_id: tenant, status: 'active' });
  });

  it('auth_lookup_user returns nothing for an unknown email', async () => {
    const { rows } = await inTx(app, null, (c) =>
      c.query('select * from auth_lookup_user($1)', [`nobody-${newId()}@example.com`]),
    );
    expect(rows).toEqual([]);
  });

  it('direct reads without tenant context see no rows', async () => {
    for (const t of ['users', 'auth_sessions', 'refresh_tokens']) {
      const { rows } = await inTx(app, null, (c) => c.query(`select * from ${t}`));
      expect(rows, t).toEqual([]);
    }
  });

  it('auth_lookup_refresh returns the documented columns for a seeded token', async () => {
    const { rows } = await inTx(app, null, (c) =>
      c.query('select * from auth_lookup_refresh($1)', [tokenHash]),
    );
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        'expires_at',
        'session_branch_id',
        'session_id',
        'session_kind',
        'session_revoked_at',
        'tenant_id',
        'token_id',
        'used_at',
        'user_id',
      ].sort(),
    );
    expect(rows[0]).toMatchObject({
      token_id: tokenId,
      session_id: sessionId,
      tenant_id: tenant,
      user_id: userId,
      used_at: null,
      session_revoked_at: null,
      session_kind: 'user',
      session_branch_id: null,
    });
    const none = await inTx(app, null, (c) =>
      c.query('select * from auth_lookup_refresh($1)', ['missing']),
    );
    expect(none.rows).toEqual([]);
  });

  it('PUBLIC has no EXECUTE on the lookup functions; lubriflow_app does', async () => {
    const { rows } = await migrator.query<{ fn: string; pub: boolean; app: boolean }>(`
      select p.proname as fn,
             coalesce(p.proacl::text, '') ~ '(^\\{|,)=X' as pub,
             has_function_privilege('lubriflow_app', p.oid, 'EXECUTE') as app
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname in ('auth_lookup_user', 'auth_lookup_refresh')`);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.pub, `${r.fn} executable by PUBLIC`).toBe(false);
      expect(r.app, `${r.fn} not executable by lubriflow_app`).toBe(true);
    }
  });
});
