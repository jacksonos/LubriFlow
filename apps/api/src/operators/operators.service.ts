import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { ErrorCode } from '@lubriflow/shared';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { userRoles, users } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';

const notFound = () =>
  new NotFoundException({ code: ErrorCode.NOT_FOUND, message: 'Operator not found' });

/** All rules run inside the request's tenant transaction (RLS scopes everything to the tenant). */
@Injectable()
export class OperatorsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    private readonly hasher: PasswordHasher,
  ) {}

  /** Sets (or resets) the PIN. Stores only an argon2id hash and clears any lockout. */
  async setPin(branchId: string, userId: string, pin: string): Promise<void> {
    await this.requireOperator(branchId, userId, true);
    const pinHash = await this.hasher.hash(pin);
    await this.db
      .current()
      .update(users)
      .set({ pinHash, pinFailedCount: 0, pinLockedUntil: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  /** Idempotent: clears the failed-attempt counter and the lock. */
  async unlock(branchId: string, userId: string): Promise<void> {
    await this.requireOperator(branchId, userId, false);
    await this.db
      .current()
      .update(users)
      .set({ pinFailedCount: 0, pinLockedUntil: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async clearPin(branchId: string, userId: string): Promise<void> {
    await this.requireOperator(branchId, userId, false);
    await this.db
      .current()
      .update(users)
      .set({ pinHash: null, pinFailedCount: 0, pinLockedUntil: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  /**
   * The target must exist in the tenant and hold a non-owner role in the working branch, else 404.
   * Setting a PIN additionally requires an active user.
   */
  private async requireOperator(
    branchId: string,
    userId: string,
    mustBeActive: boolean,
  ): Promise<void> {
    const [row] = await this.db
      .current()
      .select({ status: users.status })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .where(
        and(eq(users.id, userId), eq(userRoles.branchId, branchId), ne(userRoles.role, 'owner')),
      )
      .limit(1);
    if (!row || (mustBeActive && row.status !== 'active')) throw notFound();
  }
}
