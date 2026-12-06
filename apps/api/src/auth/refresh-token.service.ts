import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { CookieOptions } from 'express';
import { ConfigService } from '../config/config.service.js';
import { refreshTokens } from '../db/schema/index.js';
import type { Database } from '../db/tokens.js';

export const REFRESH_COOKIE = 'lf_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

@Injectable()
export class RefreshTokenService {
  private readonly ttlMs: number;
  private readonly secure: boolean;

  constructor(config: ConfigService) {
    this.ttlMs = config.get('REFRESH_TOKEN_TTL_DAYS') * 86_400_000;
    this.secure = config.get('COOKIE_SECURE');
  }

  static hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /** Stores a new token (hash only) for the session in the given tenant tx; returns the raw value. */
  async issue(tx: Database, tenantId: string, sessionId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await tx.insert(refreshTokens).values({
      tenantId,
      sessionId,
      tokenHash: RefreshTokenService.hash(token),
      expiresAt: new Date(Date.now() + this.ttlMs),
    });
    return token;
  }

  cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      maxAge: this.ttlMs,
    };
  }
}
