import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import {
  ErrorCode,
  type Branch,
  type CreateBranchRequest,
  type RenameBranchRequest,
} from '@lubriflow/shared';
import { branches } from '../db/schema/index.js';
import { RequestContext } from '../db/request-context.js';
import { TenantDb } from '../db/tenant-db.js';

const columns = {
  id: branches.id,
  name: branches.name,
  address: branches.address,
  status: branches.status,
};

const notFound = () =>
  new NotFoundException({ code: ErrorCode.NOT_FOUND, message: 'Branch not found' });

/**
 * Branch management for the current tenant. Runs in the request's tenant transaction, so RLS
 * hides other tenants' rows: an id from another tenant is indistinguishable from an unknown one.
 */
@Injectable()
export class BranchesService {
  constructor(@Inject(TenantDb) private readonly db: TenantDb) {}

  /** All branches, active and inactive (inactive stay readable for history). */
  list(): Promise<Branch[]> {
    return this.db
      .current()
      .select(columns)
      .from(branches)
      .orderBy(asc(branches.name), asc(branches.id));
  }

  async get(id: string): Promise<Branch> {
    const [row] = await this.db.current().select(columns).from(branches).where(eq(branches.id, id));
    if (!row) throw notFound();
    return row;
  }

  async create(input: CreateBranchRequest): Promise<Branch> {
    const tenantId = RequestContext.get()?.tenantId;
    if (!tenantId) throw new Error('No tenant in request context');
    const [row] = await this.db
      .current()
      .insert(branches)
      .values({ tenantId, name: input.name, address: input.address ?? null })
      .returning(columns);
    return row!;
  }

  async rename(id: string, input: RenameBranchRequest): Promise<Branch> {
    const [row] = await this.db
      .current()
      .update(branches)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(branches.id, id))
      .returning(columns);
    if (!row) throw notFound();
    return row;
  }

  /**
   * Idempotent. Protective choice: the tenant's last active branch cannot be deactivated (409),
   * otherwise nobody could select a working branch until support intervenes.
   */
  async deactivate(id: string): Promise<Branch> {
    const tx = this.db.current();
    // Lock the active rows so two concurrent deactivations cannot both pass the check.
    const active = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.status, 'active'))
      .for('update');
    const current = await this.get(id);
    if (current.status === 'inactive') return current;
    if (active.length <= 1) {
      throw new ConflictException({
        code: ErrorCode.CONFLICT,
        message: 'Cannot deactivate the last active branch',
      });
    }
    const [row] = await tx
      .update(branches)
      .set({ status: 'inactive', updatedAt: new Date() })
      .where(eq(branches.id, id))
      .returning(columns);
    return row!;
  }
}
