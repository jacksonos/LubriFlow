import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { TokenScope } from './access-token.service.js';

export interface AuthUser {
  userId: string;
  tenantId: string;
  sessionId: string;
  /** Present when the token carries a scope claim ('shared_device' is restricted by the guard). */
  scope?: TokenScope;
  /** Fixed branch of a shared-device session (claim `bid`). */
  branchId?: string;
}

export type AuthenticatedRequest = Request & { user?: AuthUser };

/** Injects the authenticated user attached to the request by JwtAuthGuard. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
  if (!user) throw new Error('CurrentUser used on a route without authentication');
  return user;
});
