import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { apiFetch, ApiError, logout } from './client';
import { identifyOperator } from './shared-mode';
import {
  getAccessToken,
  onSessionExpired,
  resetAuthState,
  setAccessToken,
  setBranchId,
} from './token-store';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
const unauth = () => json(401, { statusCode: 401, code: 'UNAUTHENTICATED', message: 'nope' });
const schema = z.object({ ok: z.boolean() });

let fetchMock: ReturnType<typeof vi.fn>;
const refreshCalls = () =>
  fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/refresh'));

beforeEach(() => {
  resetAuthState();
  localStorage.clear();
  setBranchId(null);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('apiFetch', () => {
  it('refreshes once and retries the original request', async () => {
    setAccessToken('old');
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        expect((init.headers as Record<string, string>)['X-Requested-With']).toBe('fetch');
        return json(200, { accessToken: 'new', expiresIn: 900 });
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? json(200, { ok: true }) : unauth();
    });
    await expect(apiFetch('/thing', { schema })).resolves.toEqual({ ok: true });
    expect(refreshCalls()).toHaveLength(1);
    expect(getAccessToken()).toBe('new');
  });

  it('does not refresh or retry a 401 with another code', async () => {
    setAccessToken('old');
    fetchMock.mockImplementation(async () =>
      json(401, { statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'bad' }),
    );
    const err = await apiFetch('/auth/shared-device/exit', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });
    expect(refreshCalls()).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBe('old');
  });

  it('a wrong PIN triggers exactly one identify request and no refresh', async () => {
    setAccessToken('device');
    fetchMock.mockImplementation(async () =>
      json(401, { statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'Identification failed' }),
    );
    await expect(
      identifyOperator({ userId: '55555555-5555-4555-8555-555555555555', pin: '9999' }),
    ).rejects.toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshCalls()).toHaveLength(0);
  });

  it('dedupes concurrent 401s into one refresh', async () => {
    setAccessToken('old');
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) {
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'new', expiresIn: 900 });
      }
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer new' ? json(200, { ok: true }) : unauth();
    });
    const results = await Promise.all([
      apiFetch('/a', { schema }),
      apiFetch('/b', { schema }),
      apiFetch('/c', { schema }),
    ]);
    expect(results).toHaveLength(3);
    expect(refreshCalls()).toHaveLength(1);
  });

  it('clears token and fires onSessionExpired when refresh fails', async () => {
    setAccessToken('old');
    const expired = vi.fn();
    onSessionExpired(expired);
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/auth/refresh') ? unauth() : unauth(),
    );
    await expect(apiFetch('/thing', { schema })).rejects.toBeInstanceOf(ApiError);
    expect(getAccessToken()).toBeNull();
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it('injects X-Branch-Id only when branchScoped', async () => {
    setAccessToken('t');
    setBranchId('branch-1');
    fetchMock.mockImplementation(async () => json(200, { ok: true }));
    await apiFetch('/x', { schema });
    await apiFetch('/y', { schema, branchScoped: true, operatorAssertion: 'assert' });
    const h0 = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    const h1 = fetchMock.mock.calls[1]![1].headers as Record<string, string>;
    expect(h0['X-Branch-Id']).toBeUndefined();
    expect(h0['X-Operator-Assertion']).toBeUndefined();
    expect(h1['X-Branch-Id']).toBe('branch-1');
    expect(h1['X-Operator-Assertion']).toBe('assert');
  });

  it('parses errors into ApiError including Retry-After', async () => {
    fetchMock.mockResolvedValue(
      json(
        429,
        { statusCode: 429, code: 'RATE_LIMITED', message: 'slow down', details: { a: 1 } },
        { 'Retry-After': '30' },
      ),
    );
    const err = await apiFetch('/auth/login', { method: 'POST', body: {}, anonymous: true }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      message: 'slow down',
      details: { a: 1 },
      retryAfter: 30,
    });
  });

  it('never writes the token to web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    fetchMock.mockResolvedValue(json(200, { accessToken: 'secret', expiresIn: 900 }));
    const { login } = await import('./client');
    await login({ email: 'a@b.co', password: 'pw' });
    expect(getAccessToken()).toBe('secret');
    expect(setItem).not.toHaveBeenCalled();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret');
    setItem.mockRestore();
  });

  it('logout clears the token even if the API fails', async () => {
    setAccessToken('t');
    fetchMock.mockRejectedValue(new Error('network'));
    await logout();
    expect(getAccessToken()).toBeNull();
  });
});
