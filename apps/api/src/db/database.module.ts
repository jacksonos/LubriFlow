import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
import { ConfigService } from '../config/config.service.js';
import { TenantDb } from './tenant-db.js';
import { TenantTransactionInterceptor } from './tenant-transaction.interceptor.js';
import { PG_POOL } from './tokens.js';

@Injectable()
class PoolShutdown implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      // Connects as lubriflow_app (DATABASE_URL); lazy, no connection until first query.
      useFactory: (config: ConfigService) =>
        new pg.Pool({ connectionString: config.get('DATABASE_URL') }),
    },
    TenantDb,
    TenantTransactionInterceptor,
    PoolShutdown,
  ],
  // PG_POOL is exported only for AuthLookupRepository (pre-tenant lookups); see its doc comment.
  exports: [TenantDb, TenantTransactionInterceptor, PG_POOL],
})
export class DatabaseModule {}
