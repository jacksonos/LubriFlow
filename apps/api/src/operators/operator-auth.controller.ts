import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ErrorCode,
  identifyRequestSchema,
  type ApiError,
  type IdentifyRequest,
  type IdentifyResponse,
  type OperatorListItem,
} from '@lubriflow/shared';
import {
  BranchScoped,
  CurrentBranch,
  type WorkingBranch,
} from '../access/branch-scoped.decorator.js';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { SharedDeviceAllowed } from '../auth/shared-device-allowed.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { OperatorAuthService } from './operator-auth.service.js';

/** Authorization is the device scope, not a role: see NO_ROLES_ALLOWLIST in roles.e2e-spec. */
function requireDevice(user: AuthUser): void {
  if (user.scope !== 'shared_device') {
    throw new ForbiddenException({
      code: ErrorCode.FORBIDDEN,
      message: 'Only available on a shared operator device',
    });
  }
}

@BranchScoped()
@SharedDeviceAllowed()
@Controller('operator-auth')
export class OperatorAuthController {
  constructor(private readonly auth: OperatorAuthService) {}

  @Get('operators')
  list(
    @CurrentUser() user: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
  ): Promise<OperatorListItem[]> {
    requireDevice(user);
    return this.auth.list(wb.branchId);
  }

  /**
   * Failures are written to the response directly instead of throwing: an exception would roll
   * back the request's tenant transaction and lose the failed-attempt counter / lock. The body
   * mirrors what ApiExceptionFilter renders.
   */
  @Post('identify')
  @HttpCode(200)
  async identify(
    @CurrentUser() user: AuthUser,
    @CurrentBranch() wb: WorkingBranch,
    @Body(new ZodValidationPipe(identifyRequestSchema)) body: IdentifyRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IdentifyResponse | ApiError> {
    requireDevice(user);
    const r = await this.auth.identify(
      { tenantId: user.tenantId, branchId: wb.branchId, deviceSessionId: user.sessionId },
      body.userId,
      body.pin,
    );
    if (r.kind === 'ok') return r.body;
    if (r.kind === 'locked') {
      res.setHeader('Retry-After', String(r.retryAfterSeconds));
      res.status(429);
      return {
        statusCode: 429,
        code: ErrorCode.RATE_LIMITED,
        message: 'Operator temporarily locked',
      };
    }
    res.status(401);
    return {
      statusCode: 401,
      code: ErrorCode.INVALID_CREDENTIALS,
      message: 'Identification failed',
    };
  }
}
