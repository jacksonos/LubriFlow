import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { LoginRequest } from '@lubriflow/shared';
import {
  bootstrapSession,
  decodeTokenClaims,
  getAccessToken,
  getBranchId,
  getMe,
  login as apiLogin,
  logout as apiLogout,
  onSessionExpired,
  setBranchId,
  subscribeAccessToken,
  subscribeBranchId,
} from '@/lib/api';
import { SessionContext, type SessionStatus, type SessionValue } from './session-context';

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [bootstrapping, setBootstrapping] = useState(true);
  const token = useSyncExternalStore(subscribeAccessToken, getAccessToken);
  const branchId = useSyncExternalStore(subscribeBranchId, getBranchId);

  // Restore the session after a reload using the refresh cookie.
  useEffect(() => {
    let active = true;
    void bootstrapSession().finally(() => {
      if (active) setBootstrapping(false);
    });
    return () => {
      active = false;
    };
  }, []);

  // A failed silent refresh drops the session: wipe cached data and go to login.
  useEffect(
    () =>
      onSessionExpired(() => {
        queryClient.clear();
        void navigate('/login', { replace: true });
      }),
    [queryClient, navigate],
  );

  const claims = useMemo(() => decodeTokenClaims(token), [token]);
  const mode = claims.scope;
  const deviceBranchId = claims.branchId;

  // A shared device always works on its own branch (X-Branch-Id must equal bid).
  useEffect(() => {
    if (mode === 'shared_device' && deviceBranchId) setBranchId(deviceBranchId);
  }, [mode, deviceBranchId]);

  const status: SessionStatus = bootstrapping ? 'loading' : token ? 'authenticated' : 'anonymous';

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: getMe,
    enabled: status === 'authenticated' && mode === 'user',
    staleTime: 60_000,
  });
  const me = status === 'authenticated' && mode === 'user' ? meQuery.data : undefined;

  const login = useCallback(
    async (input: LoginRequest) => {
      await apiLogin(input);
      await queryClient.fetchQuery({ queryKey: ['me'], queryFn: getMe });
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    await apiLogout();
    setBranchId(null);
    queryClient.clear();
    void navigate('/login', { replace: true });
  }, [queryClient, navigate]);

  const selectBranch = useCallback((id: string | null) => setBranchId(id), []);

  const selectedBranch = useMemo(
    () => me?.branches.find((b) => b.id === branchId) ?? null,
    [me, branchId],
  );

  const value = useMemo<SessionValue>(
    () => ({
      status,
      mode,
      deviceBranchId,
      me,
      isMeLoading: status === 'authenticated' && mode === 'user' && meQuery.isPending,
      login,
      logout,
      selectedBranch,
      selectBranch,
    }),
    [
      status,
      mode,
      deviceBranchId,
      me,
      meQuery.isPending,
      login,
      logout,
      selectedBranch,
      selectBranch,
    ],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}
