import { describe, expect, it } from 'vitest';
import {
  apiErrorSchema,
  ErrorCode,
  loginRequestSchema,
  loginResponseSchema,
  logoutResponseSchema,
  passwordSchema,
  refreshResponseSchema,
  REQUESTED_WITH_HEADER,
  BRANCH_ID_HEADER,
  OPERATOR_ASSERTION_HEADER,
} from '../index.js';

describe('loginRequestSchema', () => {
  it('trims and lowercases email', () => {
    const r = loginRequestSchema.parse({ email: '  User@Example.COM ', password: 'x' });
    expect(r.email).toBe('user@example.com');
  });
  it('rejects invalid email', () => {
    expect(loginRequestSchema.safeParse({ email: 'nope', password: 'x' }).success).toBe(false);
  });
  it('rejects empty password', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: '' }).success).toBe(false);
  });
  it('rejects overlong password', () => {
    const password = 'a'.repeat(257);
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password }).success).toBe(false);
    expect(
      loginRequestSchema.safeParse({ email: 'a@b.co', password: 'a'.repeat(256) }).success,
    ).toBe(true);
  });
  it('applies no strength rule at login', () => {
    expect(loginRequestSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(true);
  });
});

describe('passwordSchema', () => {
  it('enforces min 10 and max 256', () => {
    expect(passwordSchema.safeParse('123456789').success).toBe(false);
    expect(passwordSchema.safeParse('1234567890').success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(257)).success).toBe(false);
  });
});

describe('responses', () => {
  it('parses login/refresh responses', () => {
    const body = { accessToken: 'tok', expiresIn: 900 };
    expect(loginResponseSchema.parse(body)).toEqual(body);
    expect(refreshResponseSchema.parse(body)).toEqual(body);
    expect(loginResponseSchema.safeParse({ accessToken: 'tok' }).success).toBe(false);
  });
  it('strips refresh token from body', () => {
    const r = loginResponseSchema.parse({ accessToken: 't', expiresIn: 1, refreshToken: 'r' });
    expect('refreshToken' in r).toBe(false);
  });
  it('parses logout response', () => {
    expect(logoutResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(logoutResponseSchema.safeParse({ ok: false }).success).toBe(false);
  });
});

describe('ErrorCode', () => {
  it('has a distinct operator identification code', () => {
    expect(ErrorCode.OPERATOR_IDENTIFICATION_REQUIRED).toBe('OPERATOR_IDENTIFICATION_REQUIRED');
    expect(ErrorCode.OPERATOR_IDENTIFICATION_REQUIRED).not.toBe(ErrorCode.UNAUTHENTICATED);
  });
});

describe('apiErrorSchema', () => {
  it('parses with and without details', () => {
    const e = { statusCode: 401, code: ErrorCode.INVALID_CREDENTIALS, message: 'Invalid' };
    expect(apiErrorSchema.parse(e)).toEqual(e);
    expect(apiErrorSchema.parse({ ...e, details: [{ path: 'email' }] }).details).toBeDefined();
  });
  it('rejects malformed', () => {
    expect(apiErrorSchema.safeParse({ statusCode: '401', code: 'X', message: 'm' }).success).toBe(
      false,
    );
    expect(apiErrorSchema.safeParse({ statusCode: 401, message: 'm' }).success).toBe(false);
  });
});

describe('constants', () => {
  it('exposes header names', () => {
    expect(REQUESTED_WITH_HEADER).toBe('X-Requested-With');
    expect(BRANCH_ID_HEADER).toBe('X-Branch-Id');
    expect(OPERATOR_ASSERTION_HEADER).toBe('X-Operator-Assertion');
  });
});
