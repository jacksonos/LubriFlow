/**
 * In-memory auth state. The access token is NEVER persisted (no localStorage /
 * sessionStorage); it is restored after reload via the HttpOnly refresh cookie.
 *
 * The working branch id is not a secret, so persisting it in localStorage is
 * acceptable and lets the chosen branch survive reloads.
 */
type Listener = () => void;

let accessToken: string | null = null;
const tokenListeners = new Set<Listener>();

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  if (accessToken === token) return;
  accessToken = token;
  tokenListeners.forEach((l) => l());
}

export function clearAccessToken(): void {
  setAccessToken(null);
}

/** Compatible with React's useSyncExternalStore. */
export function subscribeAccessToken(listener: Listener): () => void {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
}

const BRANCH_KEY = 'lf_working_branch_id';
const branchListeners = new Set<Listener>();
let branchId: string | null = null;
try {
  branchId = globalThis.localStorage?.getItem(BRANCH_KEY) ?? null;
} catch {
  branchId = null;
}

export function getBranchId(): string | null {
  return branchId;
}

export function setBranchId(id: string | null): void {
  if (branchId === id) return;
  branchId = id;
  try {
    if (id) globalThis.localStorage?.setItem(BRANCH_KEY, id);
    else globalThis.localStorage?.removeItem(BRANCH_KEY);
  } catch {
    // storage unavailable: keep in memory only
  }
  branchListeners.forEach((l) => l());
}

export function subscribeBranchId(listener: Listener): () => void {
  branchListeners.add(listener);
  return () => branchListeners.delete(listener);
}

let sessionExpiredListeners = new Set<Listener>();

/** Fired when a silent refresh fails for an authenticated call. */
export function onSessionExpired(listener: Listener): () => void {
  sessionExpiredListeners.add(listener);
  return () => sessionExpiredListeners.delete(listener);
}

export function emitSessionExpired(): void {
  sessionExpiredListeners.forEach((l) => l());
}

/** Test helper. */
export function resetAuthState(): void {
  accessToken = null;
  sessionExpiredListeners = new Set();
}
