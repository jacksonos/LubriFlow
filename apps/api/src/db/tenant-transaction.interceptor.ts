import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { defer, lastValueFrom, type Observable } from 'rxjs';
import { RequestContext } from './request-context.js';
import { TenantDb } from './tenant-db.js';

/**
 * Wraps the handler in a tenant transaction when the request context has a tenantId
 * (set by the auth guard). Routes without a tenant (health, login) pass through untouched.
 * Not registered globally here; apply with @UseInterceptors or APP_INTERCEPTOR later.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly tenantDb: TenantDb) {}

  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const store = RequestContext.get();
    if (!store?.tenantId || store.tx) return next.handle();
    const tenantId = store.tenantId;
    return defer(() =>
      this.tenantDb.runInTenant(tenantId, () =>
        lastValueFrom(next.handle(), { defaultValue: undefined }),
      ),
    );
  }
}
