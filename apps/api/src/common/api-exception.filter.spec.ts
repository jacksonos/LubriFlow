import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter } from './api-exception.filter.js';

class DrizzleQueryError extends Error {
  constructor(
    message: string,
    readonly params: unknown[],
    cause: unknown,
  ) {
    super(message, { cause });
    this.name = 'DrizzleQueryError';
  }
}

function run(exception: unknown) {
  const json = vi.fn();
  const res = { status: vi.fn().mockReturnThis(), json, setHeader: vi.fn() };
  const host = { switchToHttp: () => ({ getResponse: () => res }) };
  new ApiExceptionFilter().catch(exception, host as never);
  return { res, json };
}

describe('ApiExceptionFilter logging', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does not log query parameters of drizzle-like errors', () => {
    const spy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint'), {
      code: '23505',
      constraint: 'users_email_key',
      table: 'users',
    });
    const err = new DrizzleQueryError(
      'Failed query: insert into users (email, password_hash) values ($1, $2)\nparams: secret@example.com,$argon2id$SECRETHASH',
      ['secret@example.com', '$argon2id$SECRETHASH'],
      pgError,
    );
    const { res, json } = run(err);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ code: 'INTERNAL_ERROR' }));
    expect(spy).toHaveBeenCalled();
    const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    expect(logged).not.toContain('secret@example.com');
    expect(logged).not.toContain('SECRETHASH');
    expect(logged).toContain('DrizzleQueryError');
    expect(logged).toContain('23505');
    expect(logged).toContain('users_email_key');
  });

  it('logs the message and stack of ordinary errors', () => {
    const spy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    run(new TypeError('cannot read properties of undefined'));
    const logged = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    expect(logged).toContain('TypeError');
    expect(logged).toContain('cannot read properties of undefined');
    expect(logged).toContain('at ');
  });
});
