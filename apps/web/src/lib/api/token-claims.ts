export interface TokenClaims {
  scope: 'user' | 'shared_device';
  /** Branch the device is bound to (shared-device tokens only). */
  branchId: string | null;
}

/**
 * Reads the scope claims from an access token WITHOUT verifying it (the API
 * verifies; the client only needs to know which UI to show). Unreadable tokens
 * are treated as user-scope.
 */
export function decodeTokenClaims(token: string | null): TokenClaims {
  const fallback: TokenClaims = { scope: 'user', branchId: null };
  if (!token) return fallback;
  try {
    const payload = token.split('.')[1];
    if (!payload) return fallback;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const claims: unknown = JSON.parse(atob(padded));
    if (typeof claims !== 'object' || claims === null) return fallback;
    const { scope, bid } = claims as { scope?: unknown; bid?: unknown };
    if (scope === 'shared_device') {
      return { scope, branchId: typeof bid === 'string' ? bid : null };
    }
    return fallback;
  } catch {
    return fallback;
  }
}
