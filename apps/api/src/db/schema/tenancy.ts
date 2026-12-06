import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  check,
  foreignKey,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { newId } from '../ids.js';

export const statusEnum = pgEnum('status', ['active', 'inactive']);
export const roleEnum = pgEnum('role', ['owner', 'admin', 'cashier', 'technician', 'washer']);

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    legalName: text('legal_name').notNull(),
    tradeName: text('trade_name').notNull(),
    ruc: text('ruc').notNull().unique(),
    status: statusEnum('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check('tenants_ruc_format', sql`${t.ruc} ~ '^[0-9]{11}$'`)],
);

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    address: text('address'),
    status: statusEnum('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('branches_tenant_id_id_unique').on(t.tenantId, t.id)],
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: text('name').notNull(),
    // Stored lowercased; uniqueness is case-insensitive via lower(email) index.
    email: text('email'),
    passwordHash: text('password_hash'),
    pinHash: text('pin_hash'),
    pinFailedCount: integer('pin_failed_count').notNull().default(0),
    pinLockedUntil: timestamp('pin_locked_until', { withTimezone: true }),
    status: statusEnum('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('users_tenant_id_id_unique').on(t.tenantId, t.id),
    uniqueIndex('users_email_lower_unique').on(sql`lower(${t.email})`),
  ],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id').notNull(),
    branchId: uuid('branch_id'),
    role: roleEnum('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'user_roles_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'user_roles_branch_fk',
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check('user_roles_owner_branch', sql`(${t.role} = 'owner') = (${t.branchId} IS NULL)`),
    uniqueIndex('user_roles_user_branch_unique')
      .on(t.userId, t.branchId)
      .where(sql`${t.branchId} IS NOT NULL`),
    uniqueIndex('user_roles_one_owner_per_user')
      .on(t.userId)
      .where(sql`${t.role} = 'owner'`),
  ],
);

export const sessionKindEnum = pgEnum('session_kind', ['user', 'shared_device']);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id').notNull(),
    kind: sessionKindEnum('kind').notNull(),
    branchId: uuid('branch_id'),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'auth_sessions_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'auth_sessions_branch_fk',
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    unique('auth_sessions_tenant_id_id_unique').on(t.tenantId, t.id),
    check(
      'auth_sessions_shared_device_branch',
      sql`${t.kind} <> 'shared_device' OR ${t.branchId} IS NOT NULL`,
    ),
  ],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    sessionId: uuid('session_id').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    index('refresh_tokens_session_idx').on(t.sessionId),
    // Composite FK: a token's session must belong to the same tenant (FK checks bypass RLS).
    foreignKey({
      columns: [t.tenantId, t.sessionId],
      foreignColumns: [authSessions.tenantId, authSessions.id],
      name: 'refresh_tokens_session_fk',
    }),
  ],
);

// Not tenant-scoped on purpose: attempts are recorded before a tenant is known
// (and for unknown emails). Holds only email/ip/outcome, no tenant data.
export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    email: text('email').notNull(),
    ip: text('ip'),
    succeeded: boolean('succeeded').notNull(),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('login_attempts_email_idx').on(t.email, t.attemptedAt),
    index('login_attempts_ip_idx').on(t.ip, t.attemptedAt),
  ],
);

// Single-use operator assertions issued by shared-device PIN identification.
export const operatorAssertions = pgTable(
  'operator_assertions',
  {
    jti: uuid('jti').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id').notNull(),
    deviceSessionId: uuid('device_session_id').notNull(),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'operator_assertions_user_fk',
      columns: [t.tenantId, t.userId],
      foreignColumns: [users.tenantId, users.id],
    }),
    foreignKey({
      name: 'operator_assertions_device_session_fk',
      columns: [t.tenantId, t.deviceSessionId],
      foreignColumns: [authSessions.tenantId, authSessions.id],
    }),
    index('operator_assertions_expires_at_idx').on(t.expiresAt),
  ],
);
