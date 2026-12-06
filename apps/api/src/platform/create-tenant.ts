import { loginRequestSchema, passwordSchema, rucSchema } from '@lubriflow/shared';
import type pg from 'pg';
import { z } from 'zod';
import { newId } from '../db/ids.js';
import { PasswordHasher } from '../auth/password-hasher.service.js';

const nonEmpty = z.string().trim().min(1);

export const createTenantInputSchema = z.object({
  legalName: nonEmpty,
  tradeName: nonEmpty,
  ruc: rucSchema,
  branchName: nonEmpty,
  branchAddress: z.string().trim().min(1).optional(),
  ownerName: nonEmpty,
  ownerEmail: loginRequestSchema.shape.email,
  ownerPassword: passwordSchema,
});
export type CreateTenantInput = z.input<typeof createTenantInputSchema>;

export interface CreatedTenant {
  tenantId: string;
  branchId: string;
  ownerUserId: string;
}

/** Raised for user-correctable problems (validation, duplicates). Message is safe to print. */
export class CreateTenantError extends Error {}

/**
 * Creates tenant + first branch + owner user + owner role in ONE transaction.
 * `migrator` must be a pool on the migrator role (bypasses RLS only on `tenants`).
 */
export async function createTenant(
  migrator: pg.Pool,
  rawInput: CreateTenantInput,
  hasher: PasswordHasher = new PasswordHasher(),
): Promise<CreatedTenant> {
  const parsed = createTenantInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
      .join('; ');
    throw new CreateTenantError(`Invalid input: ${msg}`);
  }
  const input = parsed.data;
  const passwordHash = await hasher.hash(input.ownerPassword);
  const ids = { tenantId: newId(), branchId: newId(), ownerUserId: newId() };

  const c = await migrator.connect();
  try {
    await c.query('BEGIN');
    await c.query('insert into tenants (id, legal_name, trade_name, ruc) values ($1, $2, $3, $4)', [
      ids.tenantId,
      input.legalName,
      input.tradeName,
      input.ruc,
    ]);
    await c.query("select set_config('app.tenant_id', $1, true)", [ids.tenantId]);
    await c.query('insert into branches (id, tenant_id, name, address) values ($1, $2, $3, $4)', [
      ids.branchId,
      ids.tenantId,
      input.branchName,
      input.branchAddress ?? null,
    ]);
    await c.query(
      'insert into users (id, tenant_id, name, email, password_hash) values ($1, $2, $3, $4, $5)',
      [ids.ownerUserId, ids.tenantId, input.ownerName, input.ownerEmail, passwordHash],
    );
    await c.query(
      "insert into user_roles (id, tenant_id, user_id, branch_id, role) values ($1, $2, $3, NULL, 'owner')",
      [newId(), ids.tenantId, ids.ownerUserId],
    );
    await c.query('COMMIT');
    return ids;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    const err = e as { code?: string; constraint?: string };
    if (err.code === '23505') {
      if (err.constraint?.includes('ruc')) {
        throw new CreateTenantError('A tenant with this RUC already exists.');
      }
      if (err.constraint?.includes('email')) {
        throw new CreateTenantError('A user with this email already exists.');
      }
    }
    throw e;
  } finally {
    c.release();
  }
}
