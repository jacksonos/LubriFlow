import { Inject, Injectable } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { PG_POOL, type Database } from './tokens.js';
import { RequestContext } from './request-context.js';
import * as schema from './schema/index.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class TenantDb {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  /**
   * Runs fn in one transaction with `app.tenant_id` set (transaction-local), so RLS applies.
   * Commits on success, rolls back and rethrows on error, always releases the connection.
   */
  async runInTenant<T>(tenantId: string, fn: (tx: Database) => Promise<T>): Promise<T> {
    if (!UUID_RE.test(tenantId)) throw new Error('Invalid tenant id');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("select set_config('app.tenant_id', $1, true)", [tenantId]);
      const tx = drizzle(client, { schema });
      const result = await RequestContext.run({ tenantId, tx }, () => fn(tx));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // connection is broken; surface the original error
      }
      throw e;
    } finally {
      client.release();
    }
  }

  /** The transaction bound to the current request. Throws outside a tenant transaction. */
  current(): Database {
    const tx = RequestContext.get()?.tx;
    if (!tx) throw new Error('No active tenant transaction: data access outside runInTenant');
    return tx;
  }
}
