import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type * as schema from './schema/index.js';

/**
 * PRIVILEGED/INTERNAL: raw pool as lubriflow_app, exported only so AuthLookupRepository can run pre-tenant lookups.
 * Besides that, only TenantDb and shutdown use it. Application code must go through TenantDb.current().
 */
export const PG_POOL = Symbol('PG_POOL');

export type Database = NodePgDatabase<typeof schema>;
