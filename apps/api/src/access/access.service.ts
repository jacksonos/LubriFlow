import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Role } from '@lubriflow/shared';
import { TenantDb } from '../db/tenant-db.js';
import { branches, userRoles } from '../db/schema/index.js';

export interface SelectableBranch {
  id: string;
  name: string;
  role: Role;
}

/** Role lookups. Runs inside the current tenant transaction (RLS scopes everything to the tenant). */
@Injectable()
export class AccessService {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  /** Owner (tenant-wide role) wins; otherwise the role held in that branch; null if none. */
  async getEffectiveRole(userId: string, branchId: string): Promise<Role | null> {
    const rows = await this.db
      .current()
      .select({ role: userRoles.role, branchId: userRoles.branchId })
      .from(userRoles)
      .where(eq(userRoles.userId, userId));
    if (rows.some((r) => r.branchId === null && r.role === 'owner')) return 'owner';
    return rows.find((r) => r.branchId === branchId)?.role ?? null;
  }

  /** True when the user holds the tenant-wide owner role. */
  async isOwner(userId: string): Promise<boolean> {
    const rows = await this.db
      .current()
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(
        and(eq(userRoles.userId, userId), isNull(userRoles.branchId), eq(userRoles.role, 'owner')),
      );
    return rows.length > 0;
  }

  /** Active branches the user can work in, with their effective role. */
  async listSelectableBranches(userId: string): Promise<SelectableBranch[]> {
    const tx = this.db.current();
    const [owner] = await tx
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(
        and(eq(userRoles.userId, userId), isNull(userRoles.branchId), eq(userRoles.role, 'owner')),
      );
    if (owner) {
      const all = await tx
        .select({ id: branches.id, name: branches.name })
        .from(branches)
        .where(eq(branches.status, 'active'))
        .orderBy(asc(branches.name), asc(branches.id));
      return all.map((b) => ({ ...b, role: 'owner' as const }));
    }
    return tx
      .select({ id: branches.id, name: branches.name, role: userRoles.role })
      .from(userRoles)
      .innerJoin(branches, eq(branches.id, userRoles.branchId))
      .where(and(eq(userRoles.userId, userId), eq(branches.status, 'active')))
      .orderBy(asc(branches.name), asc(branches.id));
  }
}
