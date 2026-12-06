import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  ErrorCode,
  type AssignRoleRequest,
  type CreateUserRequest,
  type Role,
} from '@lubriflow/shared';
import { PasswordHasher } from '../auth/password-hasher.service.js';
import { SessionService } from '../auth/session.service.js';
import { branches, userRoles, users } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';

export interface UserRoleView {
  id: string;
  role: Role;
  branchId: string | null;
}

export interface UserView {
  id: string;
  name: string;
  email: string | null;
  status: 'active' | 'inactive';
  hasPin: boolean;
  pinLocked: boolean;
  roles: UserRoleView[];
}

export interface Actor {
  tenantId: string;
  userId: string;
  branchId: string;
  role: Role;
}

/** Roles an admin may manage, and only inside their working branch. */
const ADMIN_MANAGEABLE: readonly Role[] = ['cashier', 'technician', 'washer'];

const forbidden = (message: string) =>
  new ForbiddenException({ code: ErrorCode.FORBIDDEN, message });
const conflict = (message: string) => new ConflictException({ code: ErrorCode.CONFLICT, message });
const notFound = (message: string) => new NotFoundException({ code: ErrorCode.NOT_FOUND, message });

/** Postgres error code, whether raw or wrapped by drizzle (error.cause). */
function pgCode(e: unknown): { code?: string; constraint?: string } {
  const cand = [e, (e as { cause?: unknown } | null)?.cause];
  for (const c of cand) {
    const o = c as { code?: string; constraint?: string } | null;
    if (o && typeof o.code === 'string') return { code: o.code, constraint: o.constraint };
  }
  return {};
}

/** All rules run inside the request's tenant transaction (RLS scopes everything to the tenant). */
@Injectable()
export class UsersService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
  ) {}

  async list(actor: Actor): Promise<UserView[]> {
    const tx = this.db.current();
    const rel = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .where(or(eq(userRoles.branchId, actor.branchId), eq(userRoles.role, 'owner')));
    const ids = [...new Set(rel.map((r) => r.userId))];
    if (ids.length === 0) return [];
    const rows = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        status: users.status,
        hasPin: sql<boolean>`${users.pinHash} is not null`,
        pinLocked: sql<boolean>`coalesce(${users.pinLockedUntil} > now(), false)`,
      })
      .from(users)
      .where(inArray(users.id, ids))
      .orderBy(asc(users.name), asc(users.id));
    const roles = await tx.select().from(userRoles).where(inArray(userRoles.userId, ids));
    return rows.map((u) => ({
      ...u,
      roles: this.visibleRoles(
        actor,
        roles.filter((r) => r.userId === u.id),
      ),
    }));
  }

  async create(actor: Actor, input: CreateUserRequest): Promise<UserView> {
    const tx = this.db.current();
    for (const r of input.roles) await this.assertCanGrant(actor, r);
    const passwordHash = input.password ? await this.hasher.hash(input.password) : null;
    let userId: string;
    try {
      const [u] = await tx
        .insert(users)
        .values({
          tenantId: actor.tenantId,
          name: input.name,
          email: input.email ?? null,
          passwordHash,
        })
        .returning({ id: users.id });
      userId = u!.id;
      await tx.insert(userRoles).values(
        input.roles.map((r) => ({
          tenantId: actor.tenantId,
          userId,
          branchId: r.branchId,
          role: r.role,
        })),
      );
    } catch (e) {
      const { code, constraint } = pgCode(e);
      if (code === '23505') {
        throw conflict(
          constraint === 'users_email_lower_unique'
            ? 'A user with this email already exists'
            : 'Duplicate role assignment',
        );
      }
      throw e;
    }
    return this.view(actor, userId);
  }

  async assignRole(actor: Actor, userId: string, input: AssignRoleRequest): Promise<UserRoleView> {
    const tx = this.db.current();
    await this.requireUser(userId);
    if (actor.role !== 'owner') await this.requireUserInBranch(userId, actor.branchId);
    await this.assertCanGrant(actor, input);
    const existing = await tx
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(
        and(
          eq(userRoles.userId, userId),
          input.branchId === null
            ? isNull(userRoles.branchId)
            : eq(userRoles.branchId, input.branchId),
        ),
      );
    if (existing.length > 0) throw conflict('User already has a role in this scope');
    try {
      const [row] = await tx
        .insert(userRoles)
        .values({
          tenantId: actor.tenantId,
          userId,
          branchId: input.branchId,
          role: input.role,
        })
        .returning({ id: userRoles.id, role: userRoles.role, branchId: userRoles.branchId });
      return row!;
    } catch (e) {
      if (pgCode(e).code === '23505') throw conflict('User already has a role in this scope');
      throw e;
    }
  }

  async removeRole(actor: Actor, userId: string, roleId: string): Promise<void> {
    const tx = this.db.current();
    await this.requireUser(userId);
    const [row] = await tx
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.id, roleId), eq(userRoles.userId, userId)));
    if (!row) throw notFound('Role assignment not found');
    if (actor.role !== 'owner') {
      if (!ADMIN_MANAGEABLE.includes(row.role) || row.branchId !== actor.branchId) {
        throw forbidden('Insufficient privileges to remove this role');
      }
    }
    if (row.role === 'owner') await this.assertNotLastOwner(userId);
    await tx.delete(userRoles).where(eq(userRoles.id, roleId));
  }

  /** Idempotent: deactivating an inactive user still revokes any remaining sessions. */
  async deactivate(actor: Actor, userId: string): Promise<UserView> {
    const tx = this.db.current();
    await this.requireUser(userId);
    const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, userId));
    if (actor.role !== 'owner') {
      // Roleless users (every() is vacuously true) are owner-only.
      const ok =
        roles.length > 0 &&
        roles.every((r) => ADMIN_MANAGEABLE.includes(r.role) && r.branchId === actor.branchId);
      if (!ok) throw forbidden('Insufficient privileges to deactivate this user');
    }
    if (roles.some((r) => r.role === 'owner')) await this.assertNotLastOwner(userId);
    await tx
      .update(users)
      .set({ status: 'inactive', updatedAt: new Date() })
      .where(eq(users.id, userId));
    await this.sessions.revokeAllForUser(userId);
    return this.view(actor, userId);
  }

  // --- rules ---

  /** Authorizes granting `r` and validates the branch exists, is active and in this tenant. */
  private async assertCanGrant(actor: Actor, r: AssignRoleRequest): Promise<void> {
    if (actor.role !== 'owner') {
      if (!ADMIN_MANAGEABLE.includes(r.role) || r.branchId !== actor.branchId) {
        throw forbidden('Insufficient privileges to grant this role');
      }
    }
    if (r.branchId === null) return;
    const [b] = await this.db
      .current()
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, r.branchId), eq(branches.status, 'active')));
    if (!b) throw notFound('Branch not found');
  }

  /**
   * Blocks removing the owner role from / deactivating the last active owner. Locks the tenant's
   * owner role rows (stable order) so concurrent removals serialize, then counts.
   */
  private async assertNotLastOwner(targetUserId: string): Promise<void> {
    const tx = this.db.current();
    const owners = await tx
      .select({ userId: userRoles.userId, status: users.status })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(eq(userRoles.role, 'owner'))
      .orderBy(asc(userRoles.id))
      .for('update', { of: userRoles });
    const target = owners.find((o) => o.userId === targetUserId);
    if (!target || target.status !== 'active') return;
    // Re-read statuses after the lock was acquired (a concurrent deactivation may have committed).
    const active = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(userRoles.role, 'owner'),
          eq(users.status, 'active'),
          ne(userRoles.userId, targetUserId),
        ),
      );
    if (active.length === 0) throw conflict('A tenant needs at least one owner');
  }

  private async requireUser(userId: string): Promise<void> {
    const [u] = await this.db
      .current()
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId));
    if (!u) throw notFound('User not found');
  }

  /** 404 (same as unknown) unless the user holds a role in the branch, hiding other branches. */
  private async requireUserInBranch(userId: string, branchId: string): Promise<void> {
    const rows = await this.db
      .current()
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.branchId, branchId)))
      .limit(1);
    if (rows.length === 0) throw notFound('User not found');
  }

  private visibleRoles(
    actor: Actor,
    roles: { id: string; role: Role; branchId: string | null }[],
  ): UserRoleView[] {
    return roles
      .filter((r) => actor.role === 'owner' || r.role === 'owner' || r.branchId === actor.branchId)
      .map((r) => ({ id: r.id, role: r.role, branchId: r.branchId }));
  }

  private async view(actor: Actor, userId: string): Promise<UserView> {
    const tx = this.db.current();
    const [u] = await tx
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        status: users.status,
        hasPin: sql<boolean>`${users.pinHash} is not null`,
        pinLocked: sql<boolean>`coalesce(${users.pinLockedUntil} > now(), false)`,
      })
      .from(users)
      .where(eq(users.id, userId));
    if (!u) throw notFound('User not found');
    const roles = await tx.select().from(userRoles).where(eq(userRoles.userId, userId));
    return { ...u, roles: this.visibleRoles(actor, roles) };
  }
}
