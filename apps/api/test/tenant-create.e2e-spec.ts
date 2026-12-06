import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordHasher } from '../src/auth/password-hasher.service.js';
import { CreateTenantError, createTenant } from '../src/platform/create-tenant.js';
import { cleanupAll, inTx, migratorPool, randomRuc } from './support/fixtures.js';

describe('createTenant (platform CLI core)', () => {
  let migrator: pg.Pool;
  const hasher = new PasswordHasher();
  const tenants: string[] = [];
  const emailOf = () => `Owner-${Math.random().toString(36).slice(2)}@Example.com`;
  const base = () => ({
    legalName: 'Lubricentro Test SAC',
    tradeName: 'Lubri Test',
    ruc: randomRuc(),
    branchName: 'Principal',
    branchAddress: 'Av. Siempre Viva 123',
    ownerName: 'Owner',
    ownerEmail: emailOf(),
    ownerPassword: 'correct horse battery',
  });

  beforeAll(() => {
    migrator = migratorPool();
  });
  afterAll(async () => {
    await cleanupAll(migrator, tenants);
    await migrator.end();
  });

  const count = async (sql: string, params: unknown[]) =>
    Number((await migrator.query(sql, params)).rows[0].n);

  it('creates tenant, branch, owner user and owner role', async () => {
    const input = base();
    const created = await createTenant(migrator, input, hasher);
    tenants.push(created.tenantId);

    const { rows } = await inTx(migrator, created.tenantId, (c) =>
      c.query(
        `select b.id as branch_id, b.address, r.role, r.branch_id as role_branch, u.email
           from branches b, user_roles r, users u
          where b.tenant_id = $1 and r.user_id = u.id and u.id = $2`,
        [created.tenantId, created.ownerUserId],
      ),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      branch_id: created.branchId,
      address: input.branchAddress,
      role: 'owner',
      role_branch: null,
      email: input.ownerEmail.toLowerCase(),
    });

    const lookup = await migrator.query('select * from auth_lookup_user($1)', [
      input.ownerEmail.toUpperCase(),
    ]);
    expect(lookup.rows).toHaveLength(1);
    expect(lookup.rows[0]).toMatchObject({
      id: created.ownerUserId,
      tenant_id: created.tenantId,
    });
    expect(lookup.rows[0].password_hash).not.toContain(input.ownerPassword);
    expect(await hasher.verify(lookup.rows[0].password_hash, input.ownerPassword)).toBe(true);
  });

  it('rejects an invalid RUC and writes nothing', async () => {
    const input = { ...base(), ruc: '1234' };
    await expect(createTenant(migrator, input, hasher)).rejects.toThrow(/RUC must be exactly 11/);
    expect(
      await count('select count(*) n from tenants where legal_name = $1 and ruc = $2', [
        input.legalName,
        input.ruc,
      ]),
    ).toBe(0);
    expect(await count('select count(*) n from auth_lookup_user($1)', [input.ownerEmail])).toBe(0);
  });

  it('rejects a weak password', async () => {
    await expect(
      createTenant(migrator, { ...base(), ownerPassword: 'short' }, hasher),
    ).rejects.toBeInstanceOf(CreateTenantError);
  });

  it('rejects a duplicate RUC', async () => {
    const first = base();
    tenants.push((await createTenant(migrator, first, hasher)).tenantId);
    await expect(createTenant(migrator, { ...base(), ruc: first.ruc }, hasher)).rejects.toThrow(
      'A tenant with this RUC already exists.',
    );
  });

  it('rejects a duplicate email and rolls back the whole transaction', async () => {
    const first = base();
    tenants.push((await createTenant(migrator, first, hasher)).tenantId);
    const second = { ...base(), ownerEmail: first.ownerEmail.toUpperCase() };
    await expect(createTenant(migrator, second, hasher)).rejects.toThrow(
      'A user with this email already exists.',
    );
    expect(await count('select count(*) n from tenants where ruc = $1', [second.ruc])).toBe(0);
  });
});
