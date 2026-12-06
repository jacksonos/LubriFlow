import {
  ForbiddenException,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { defer, mergeMap, type Observable } from 'rxjs';
import { ErrorCode, type Role } from '@lubriflow/shared';
import { RequestContext } from '../db/request-context.js';
import { AccessService } from './access.service.js';
import { BRANCH_SCOPED_KEY } from './branch-scoped.decorator.js';
import { ROLES_KEY } from './roles.decorator.js';

const insufficient = () =>
  new ForbiddenException({ code: ErrorCode.FORBIDDEN, message: 'Insufficient role' });

/**
 * Enforces @Roles. Must run AFTER BranchContextInterceptor (which resolves the branch role)
 * and inside the tenant transaction (owner lookup on non-branch-scoped routes).
 */
@Injectable()
export class RolesInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    if (!roles) return next.handle();
    const scoped = this.reflector.getAllAndOverride<boolean | undefined>(
      BRANCH_SCOPED_KEY,
      targets,
    );
    return defer(async () => {
      const s = RequestContext.get();
      if (scoped) {
        if (!s?.role || !roles.includes(s.role)) throw insufficient();
        return;
      }
      if (!s?.userId || !roles.includes('owner') || !(await this.access.isOwner(s.userId))) {
        throw insufficient();
      }
    }).pipe(mergeMap(() => next.handle()));
  }
}
