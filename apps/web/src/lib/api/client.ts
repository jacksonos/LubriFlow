import type { z } from 'zod';
import {
  apiErrorSchema,
  BRANCH_ID_HEADER,
  loginResponseSchema,
  meResponseSchema,
  OPERATOR_ASSERTION_HEADER,
  refreshResponseSchema,
  REQUESTED_WITH_HEADER,
  type LoginRequest,
} from '@lubriflow/shared';
import {
  clearAccessToken,
  emitSessionExpired,
  getAccessToken,
  getBranchId,
  setAccessToken,
} from './token-store';

export const API_BASE = '/api/v1';

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryAfter?: number;

  constructor(init: {
    statusCode: number;
    code: string;
    message: string;
    details?: unknown;
    retryAfter?: number;
  }) {
    super(init.message);
    this.name = 'ApiError';
    this.statusCode = init.statusCode;
    this.code = init.code;
    this.details = init.details;
    this.retryAfter = init.retryAfter;
  }
}

export interface ApiFetchOptions<S extends z.ZodType> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  schema?: S;
  branchScoped?: boolean;
  operatorAssertion?: string;
  /** Skip the Bearer header and the 401 refresh-and-retry logic. */
  anonymous?: boolean;
}

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get('Retry-After');
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

async function toApiError(res: Response): Promise<ApiError> {
  const retryAfter = parseRetryAfter(res);
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    payload = undefined;
  }
  const parsed = apiErrorSchema.safeParse(payload);
  if (parsed.success) {
    return new ApiError({ ...parsed.data, retryAfter });
  }
  return new ApiError({
    statusCode: res.status,
    code: 'UNKNOWN_ERROR',
    message: res.statusText || 'Request failed',
    retryAfter,
  });
}

async function rawRequest<S extends z.ZodType>(
  path: string,
  opts: ApiFetchOptions<S>,
): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getAccessToken();
  if (token && !opts.anonymous) headers.Authorization = `Bearer ${token}`;
  if (opts.branchScoped) {
    const branchId = getBranchId();
    if (branchId) headers[BRANCH_ID_HEADER] = branchId;
  }
  if (opts.operatorAssertion) headers[OPERATOR_ASSERTION_HEADER] = opts.operatorAssertion;

  return fetch(`${API_BASE}${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    credentials: 'include',
  });
}

/**
 * Only an UNAUTHENTICATED 401 (expired/invalid access token) justifies refresh-and-retry. Other
 * 401s (wrong PIN, wrong credentials, missing operator assertion) must not be re-sent: that would
 * count a second failed attempt toward lockout.
 */
async function isExpiredToken(res: Response): Promise<boolean> {
  try {
    const parsed = apiErrorSchema.safeParse(await res.clone().json());
    return parsed.success && parsed.data.code === 'UNAUTHENTICATED';
  } catch {
    return false;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

/** Performs one silent refresh; concurrent callers share a single request. */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { [REQUESTED_WITH_HEADER]: 'fetch', Accept: 'application/json' },
        credentials: 'include',
      });
      if (!res.ok) return false;
      const data = refreshResponseSchema.parse(await res.json());
      setAccessToken(data.accessToken);
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function apiFetch<S extends z.ZodType>(
  path: string,
  opts: ApiFetchOptions<S> = {},
): Promise<z.infer<S>> {
  let res = await rawRequest(path, opts);

  if (res.status === 401 && !opts.anonymous && getAccessToken() && (await isExpiredToken(res))) {
    const ok = await refreshSession();
    if (!ok) {
      clearAccessToken();
      emitSessionExpired();
      throw await toApiError(res);
    }
    res = await rawRequest(path, opts);
  }

  if (!res.ok) throw await toApiError(res);
  if (!opts.schema) return undefined as never;
  return opts.schema.parse(await res.json());
}

/** Tries to restore a session after reload using the refresh cookie. */
export async function bootstrapSession(): Promise<boolean> {
  return refreshSession();
}

export async function login(input: LoginRequest) {
  const data = await apiFetch('/auth/login', {
    method: 'POST',
    body: input,
    schema: loginResponseSchema,
    anonymous: true,
  });
  setAccessToken(data.accessToken);
  return data;
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } catch {
    // ignore: local state is cleared regardless
  } finally {
    clearAccessToken();
  }
}

export function getMe() {
  return apiFetch('/me', { schema: meResponseSchema });
}
