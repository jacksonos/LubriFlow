import { Body, Controller, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ErrorCode,
  REQUESTED_WITH_HEADER,
  loginRequestSchema,
  type LoginRequest,
  type LoginResponse,
  sharedDeviceExitRequestSchema,
  type LogoutResponse,
  type SharedDeviceExitRequest,
  type SharedDeviceResponse,
  type RefreshResponse,
} from '@lubriflow/shared';
import {
  BranchScoped,
  CurrentBranch,
  type WorkingBranch,
} from '../access/branch-scoped.decorator.js';
import { Roles } from '../access/roles.decorator.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, type AuthUser } from './current-user.decorator.js';
import { Public } from './public.decorator.js';
import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  RefreshTokenService,
} from './refresh-token.service.js';
import { SharedDeviceAllowed } from './shared-device-allowed.decorator.js';
import { SessionService } from './session.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const { refreshToken, ...response } = await this.auth.login(body, req.ip ?? null);
    res.cookie(REFRESH_COOKIE, refreshToken, this.refreshTokens.cookieOptions());
    return response;
  }

  /**
   * Cookie-authenticated, so CSRF-sensitive: requires a custom X-Requested-With header (cannot be
   * sent cross-site without CORS preflight). Missing header or cookie is 401 UNAUTHENTICATED.
   */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    const clearCookie = () => {
      const opts = this.refreshTokens.cookieOptions();
      delete opts.maxAge;
      res.clearCookie(REFRESH_COOKIE, { ...opts, path: REFRESH_COOKIE_PATH });
    };
    const header = req.get(REQUESTED_WITH_HEADER);
    const cookie: unknown = req.cookies?.[REFRESH_COOKIE];
    if (!header || typeof cookie !== 'string' || !cookie) {
      throw new UnauthorizedException({
        code: ErrorCode.UNAUTHENTICATED,
        message: 'Authentication required',
      });
    }
    try {
      const { refreshToken, ...response } = await this.auth.refresh(cookie);
      res.cookie(REFRESH_COOKIE, refreshToken, this.refreshTokens.cookieOptions());
      return response;
    } catch (e) {
      if (e instanceof UnauthorizedException) clearCookie();
      throw e;
    }
  }

  /**
   * Revokes the current session and clears the refresh cookie. Requires a valid access token, so
   * the web client should call it before discarding its tokens; if the access token has already
   * expired the call cannot authenticate and the stale session simply expires on its own.
   * Idempotent: an already revoked session still returns 200.
   */
  @Post('logout')
  @HttpCode(200)
  async logout(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LogoutResponse> {
    await this.sessions.revoke(user.sessionId);
    const opts = this.refreshTokens.cookieOptions();
    delete opts.maxAge;
    res.clearCookie(REFRESH_COOKIE, { ...opts, path: REFRESH_COOKIE_PATH });
    return { ok: true };
  }

  /**
   * Switches this device into shared operator mode for the working branch. Called with a normal
   * user token of an owner/admin; the caller's user session is revoked and the response carries a
   * 'shared_device' access token (plus the device refresh cookie).
   */
  @Post('shared-device')
  @BranchScoped()
  @Roles('owner', 'admin')
  @HttpCode(200)
  async enableSharedDevice(
    @CurrentUser() user: AuthUser,
    @CurrentBranch() branch: WorkingBranch,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SharedDeviceResponse> {
    const { refreshToken, ...response } = await this.auth.enableSharedDevice(user, branch.branchId);
    res.cookie(REFRESH_COOKIE, refreshToken, this.refreshTokens.cookieOptions());
    return response;
  }

  /**
   * Leaves shared operator mode. Authorized by the owner/admin password in the body rather than
   * by @Roles (the device token's user is not the one proving authority), hence the allowlist
   * entry in test/roles.e2e-spec.ts.
   */
  @SharedDeviceAllowed()
  @Post('shared-device/exit')
  @HttpCode(200)
  async exitSharedDevice(
    @CurrentUser() device: AuthUser,
    @Body(new ZodValidationPipe(sharedDeviceExitRequestSchema)) body: SharedDeviceExitRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const { refreshToken, ...response } = await this.auth.exitSharedDevice(
      device,
      body,
      req.ip ?? null,
    );
    res.cookie(REFRESH_COOKIE, refreshToken, this.refreshTokens.cookieOptions());
    return response;
  }
}
