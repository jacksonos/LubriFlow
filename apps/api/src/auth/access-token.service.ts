import { Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import { ConfigService } from '../config/config.service.js';

export interface AccessTokenClaims {
  sub: string;
  tid: string;
  sid: string;
  /** Token scope; 'shared_device' tokens are restricted to @SharedDeviceAllowed() routes. */
  scope?: TokenScope;
  /** Fixed working branch; present (and required) exactly for 'shared_device' tokens. */
  bid?: string;
}

export interface OperatorAssertionClaims {
  jti: string;
  sub: string;
  tid: string;
  sid: string;
  bid: string;
}

export type TokenScope = 'user' | 'shared_device';

@Injectable()
export class AccessTokenService {
  private readonly key: Uint8Array;
  readonly expiresIn: number;

  constructor(config: ConfigService) {
    this.key = new TextEncoder().encode(config.get('JWT_SECRET'));
    this.expiresIn = config.get('ACCESS_TOKEN_TTL_SECONDS');
  }

  /** HS256 JWT with claims sub (user), tid (tenant), sid (session), iat, exp. */
  sign(claims: AccessTokenClaims): Promise<string> {
    return new SignJWT({
      tid: claims.tid,
      sid: claims.sid,
      ...(claims.scope ? { scope: claims.scope } : {}),
      ...(claims.bid ? { bid: claims.bid } : {}),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.sub)
      .setIssuedAt()
      .setExpirationTime(`${this.expiresIn}s`)
      .sign(this.key);
  }

  /**
   * Single-use operator assertion (typ 'operator_assertion'): proves which operator identified on
   * a shared device. Lives `ttlSeconds`; the jti is stored in operator_assertions.
   */
  signOperatorAssertion(c: {
    jti: string;
    sub: string;
    tid: string;
    sid: string;
    bid: string;
    ttlSeconds: number;
  }): Promise<string> {
    return new SignJWT({ typ: 'operator_assertion', tid: c.tid, sid: c.sid, bid: c.bid })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(c.jti)
      .setSubject(c.sub)
      .setIssuedAt()
      .setExpirationTime(`${c.ttlSeconds}s`)
      .sign(this.key);
  }

  /** Throws when the token is malformed, expired, not signed with HS256 and our key, or not an assertion. */
  async verifyOperatorAssertion(token: string): Promise<OperatorAssertionClaims> {
    const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
    const { typ, jti, sub, tid, sid, bid } = payload;
    if (
      typ !== 'operator_assertion' ||
      typeof jti !== 'string' ||
      typeof sub !== 'string' ||
      typeof tid !== 'string' ||
      typeof sid !== 'string' ||
      typeof bid !== 'string'
    ) {
      throw new Error('Not an operator assertion');
    }
    return { jti, sub, tid, sid, bid };
  }

  /** Throws when the token is malformed, expired or not signed with HS256 and our key. */
  async verify(token: string): Promise<AccessTokenClaims> {
    const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
    // Operator assertions share the key; they must never be usable as access tokens.
    if (payload.typ !== undefined) throw new Error('Not an access token');
    const { sub, tid, sid } = payload;
    if (typeof sub !== 'string' || typeof tid !== 'string' || typeof sid !== 'string') {
      throw new Error('Invalid token claims');
    }
    const { scope } = payload;
    if (scope === undefined) return { sub, tid, sid };
    if (scope !== 'user' && scope !== 'shared_device') throw new Error('Invalid token scope');
    if (scope === 'shared_device') {
      if (typeof payload.bid !== 'string') throw new Error('Shared-device token without branch');
      return { sub, tid, sid, scope, bid: payload.bid };
    }
    return { sub, tid, sid, scope };
  }
}
