import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { defer, mergeMap, type Observable } from 'rxjs';
import { BRANCH_ID_HEADER, ErrorCode, uuidSchema } from '@lubriflow/shared';
import type { AuthenticatedRequest } from '../auth/current-user.decorator.js';
import { RequestContext } from '../db/request-context.js';
import { branches } from '../db/schema/index.js';
import { TenantDb } from '../db/tenant-db.js';
import { AccessService } from './access.service.js';
import { BRANCH_SCOPED_KEY } from './branch-scoped.decorator.js';

const forbidden = (message: string) =>
  new ForbiddenException({ code: ErrorCode.FORBIDDEN, message });

/**
 * Resolves the working branch for @BranchScoped routes on every request (never cached).
 * It is an interceptor registered AFTER TenantTransactionInterceptor (a guard would run before
 * the tenant transaction exists), so the lookups reuse the request's transaction and RLS.
 */
@Injectable()
export class BranchContextInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
    private readonly db: TenantDb,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const scoped = this.reflector.getAllAndOverride<boolean | undefined>(BRANCH_SCOPED_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!scoped) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers[BRANCH_ID_HEADER.toLowerCase()];
    return defer(async () => {
      const parsed = uuidSchema.safeParse(Array.isArray(header) ? undefined : header);
      if (!parsed.success) {
        throw new BadRequestException({
          code: ErrorCode.VALIDATION_ERROR,
          message: `${BRANCH_ID_HEADER} header is required and must be a valid UUID`,
        });
      }
      const branchId = parsed.data;
      // A shared-device session is pinned to its branch; the header cannot pick another one.
      const authUser = (req as AuthenticatedRequest).user;
      if (authUser?.scope === 'shared_device' && authUser.branchId !== branchId) {
        throw forbidden('Branch not available');
      }
      const userId = RequestContext.get()?.userId;
      if (!userId) throw forbidden('Forbidden');

      const [branch] = await this.db
        .current()
        .select({ status: branches.status })
        .from(branches)
        .where(eq(branches.id, branchId));
      // Unknown or other-tenant branches look identical (RLS hides them).
      if (!branch) throw forbidden('Branch not available');
      if (branch.status !== 'active') throw forbidden('Branch is inactive');
      const role = await this.access.getEffectiveRole(userId, branchId);
      if (!role) throw forbidden('Branch not available');
      RequestContext.set({ branchId, role });
    }).pipe(mergeMap(() => next.handle()));
  }
}
