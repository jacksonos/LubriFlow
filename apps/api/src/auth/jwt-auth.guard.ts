import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@lubriflow/shared';
import { RequestContext } from '../db/request-context.js';
import { AccessTokenService } from './access-token.service.js';
import type { AuthenticatedRequest, AuthUser } from './current-user.decorator.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { SHARED_DEVICE_ALLOWED_KEY } from './shared-device-allowed.decorator.js';

const unauthenticated = () =>
  new UnauthorizedException({
    code: ErrorCode.UNAUTHENTICATED,
    message: 'Authentication required',
  });

/**
 * Global guard: routes are denied unless marked @Public() (handler or controller).
 * Also enforces token scope (see @SharedDeviceAllowed()).
 * Stateless by design: it only verifies the JWT and never hits the database, so session
 * revocation takes effect at the next refresh (access token TTL, at most 15 minutes).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const match = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '');
    if (!match?.[1]) throw unauthenticated();

    let claims;
    try {
      claims = await this.tokens.verify(match[1]);
    } catch {
      throw unauthenticated();
    }

    const user: AuthUser = {
      userId: claims.sub,
      tenantId: claims.tid,
      sessionId: claims.sid,
      ...(claims.scope ? { scope: claims.scope } : {}),
      ...(claims.bid ? { branchId: claims.bid } : {}),
    };
    // Shared-device tokens may only call routes explicitly marked @SharedDeviceAllowed().
    if (claims.scope === 'shared_device') {
      const allowed = this.reflector.getAllAndOverride<boolean | undefined>(
        SHARED_DEVICE_ALLOWED_KEY,
        [ctx.getHandler(), ctx.getClass()],
      );
      if (!allowed) {
        throw new ForbiddenException({
          code: ErrorCode.FORBIDDEN,
          message: 'Not allowed in shared operator mode',
        });
      }
    }
    req.user = user;
    RequestContext.set({ userId: user.userId, tenantId: user.tenantId, sessionId: user.sessionId });
    return true;
  }
}
