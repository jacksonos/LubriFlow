import { eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../src/db/schema/index.js';

const { tenants, branches, users, userRoles } = schema;

// Seeds as the migrator (table owner). RLS is FORCEd, so tenant-owned rows are written
// inside a transaction that sets app.tenant_id; tenants have a migrator-only policy.
const url = process.env.TEST_DATABASE_MIGRATOR_URL;

type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>['transaction']>[0]>[0];

describe('tenancy schema', () => {
  let pool: pg.Pool;
  let db: NodePgDatabase<typeof schema>;
  let rucSeq = Math.floor(Math.random() * 1e8);
  const tenantIds: string[] = [];

  const withTenant = <T>(tenantId: string, fn: (tx: Tx) => Promise<T>) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return fn(tx);
    });

  const mkTenant = async () => {
    const [t] = await db
      .insert(tenants)
      .values({ legalName: 'Legal SAC', tradeName: 'Trade', ruc: String(20000000000 + rucSeq++) })
      .returning();
    tenantIds.push(t!.id);
    return t!;
  };
  const mkBranch = async (tenantId: string) =>
    (
      await withTenant(tenantId, (tx) =>
        tx.insert(branches).values({ tenantId, name: 'Main' }).returning(),
      )
    )[0]!;
  const mkUser = async (tenantId: string, email?: string) =>
    (
      await withTenant(tenantId, (tx) =>
        tx.insert(users).values({ tenantId, name: 'U', email }).returning(),
      )
    )[0]!;

  beforeAll(() => {
    if (!url) throw new Error('TEST_DATABASE_MIGRATOR_URL is not set; DB tests cannot be skipped');
    pool = new pg.Pool({ connectionString: url });
    db = drizzle(pool, { schema });
  });
  afterEach(async () => {
    for (const id of tenantIds.splice(0)) {
      await withTenant(id, async (tx) => {
        await tx.delete(userRoles).where(eq(userRoles.tenantId, id));
        await tx.delete(users).where(eq(users.tenantId, id));
        await tx.delete(branches).where(eq(branches.tenantId, id));
      });
      await db.delete(tenants).where(eq(tenants.id, id));
    }
  });
  afterAll(() => pool?.end());

  it('inserts tenant, branch, user, owner role and branch role', async () => {
    const t = await mkTenant();
    const b = await mkBranch(t.id);
    const u = await mkUser(t.id, 'a@example.com');
    await withTenant(t.id, async (tx) => {
      await tx.insert(userRoles).values({ tenantId: t.id, userId: u.id, role: 'owner' });
      await tx
        .insert(userRoles)
        .values({ tenantId: t.id, userId: u.id, branchId: b.id, role: 'washer' });
    });
    expect(u.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    const rows = await withTenant(t.id, (tx) =>
      tx.select().from(userRoles).where(eq(userRoles.userId, u.id)),
    );
    expect(rows).toHaveLength(2);
  });

  it('rejects a non-owner role without branch', async () => {
    const t = await mkTenant();
    const u = await mkUser(t.id);
    await expect(
      withTenant(t.id, (tx) =>
        tx.insert(userRoles).values({ tenantId: t.id, userId: u.id, role: 'cashier' }),
      ),
    ).rejects.toThrow();
  });

  it('rejects an owner role with a branch', async () => {
    const t = await mkTenant();
    const b = await mkBranch(t.id);
    const u = await mkUser(t.id);
    await expect(
      withTenant(t.id, (tx) =>
        tx
          .insert(userRoles)
          .values({ tenantId: t.id, userId: u.id, branchId: b.id, role: 'owner' }),
      ),
    ).rejects.toThrow();
  });

  it('rejects an invalid RUC', async () => {
    await expect(
      db.insert(tenants).values({ legalName: 'x', tradeName: 'x', ruc: '1234' }),
    ).rejects.toThrow();
  });

  it('rejects duplicate email differing only in case', async () => {
    const t = await mkTenant();
    await mkUser(t.id, 'dup@example.com');
    await expect(mkUser(t.id, 'DUP@example.com')).rejects.toThrow();
  });

  it('rejects a role referencing a branch of another tenant', async () => {
    const t1 = await mkTenant();
    const t2 = await mkTenant();
    const b2 = await mkBranch(t2.id);
    const u1 = await mkUser(t1.id);
    await expect(
      withTenant(t1.id, (tx) =>
        tx
          .insert(userRoles)
          .values({ tenantId: t1.id, userId: u1.id, branchId: b2.id, role: 'admin' }),
      ),
    ).rejects.toThrow();
  });
});
