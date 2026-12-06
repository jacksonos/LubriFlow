import { Body, Controller, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ErrorCode,
  REQUESTED_WITH_HEADER,
  loginRequestSchema,
  type LoginRequest,
  type LoginResponse,
  type LogoutResponse,
  type RefreshResponse,
} from '@lubriflow/shared';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AuthService } from './auth.service.js';
import { CurrentUser, type AuthUser } from './current-user.decorator.js';
import { Public } from './public.decorator.js';
import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  RefreshTokenService,
} from './refresh-token.service.js';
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
}
