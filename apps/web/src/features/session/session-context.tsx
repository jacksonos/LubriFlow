import { createContext, useContext } from 'react';
import type { LoginRequest, MeResponse } from '@lubriflow/shared';

export type SessionStatus = 'loading' | 'anonymous' | 'authenticated';
export type BranchAccess = MeResponse['branches'][number];

export type SessionMode = 'user' | 'shared_device';

export interface SessionValue {
  status: SessionStatus;
  /** `shared_device` when the access token is device-scoped (no `/me`). */
  mode: SessionMode;
  /** Branch the shared device is bound to (null in user mode). */
  deviceBranchId: string | null;
  /** Undefined until `/me` has loaded (or while anonymous). */
  me: MeResponse | undefined;
  isMeLoading: boolean;
  login: (input: LoginRequest) => Promise<void>;
  logout: () => Promise<void>;
  /** Selected branch, resolved against `me.branches`; null if unset or stale. */
  selectedBranch: BranchAccess | null;
  selectBranch: (branchId: string | null) => void;
}

export const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
