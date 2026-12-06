import { AsyncLocalStorage } from 'node:async_hooks';
import type { Role } from '@lubriflow/shared';
import type { Database } from './tokens.js';

/** Per-request state carried through async calls. Later tasks add auth fields. */
export interface RequestContextStore {
  tenantId?: string;
  userId?: string;
  sessionId?: string;
  branchId?: string;
  /** Effective role in the working branch (set by BranchContextInterceptor). */
  role?: Role;
  operatorId?: string;
  /** Drizzle handle bound to the open tenant transaction (set by TenantDb.runInTenant). */
  tx?: Database;
}

const storage = new AsyncLocalStorage<RequestContextStore>();

export const RequestContext = {
  /** Runs fn inside a new context (shallow copy of the parent one, merged with `initial`). */
  run<T>(initial: RequestContextStore, fn: () => T): T {
    return storage.run({ ...storage.getStore(), ...initial }, fn);
  },
  /** Current store, or undefined when outside any request context. */
  get(): RequestContextStore | undefined {
    return storage.getStore();
  },
  /** Mutates the current store (e.g. an auth guard sets tenantId). Throws outside a context. */
  set(patch: Partial<RequestContextStore>): void {
    const s = storage.getStore();
    if (!s) throw new Error('No active request context');
    Object.assign(s, patch);
  },
};
