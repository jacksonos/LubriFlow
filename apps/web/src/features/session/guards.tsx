import { Navigate, Outlet, useLocation } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useSession } from './session-context';

export function FullScreenMessage({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-8 text-lg text-muted-foreground">
      {children}
    </main>
  );
}

/** Requires an authenticated session with `/me` loaded. */
export function RequireAuth() {
  const { status, mode, me, isMeLoading, logout } = useSession();
  const location = useLocation();

  if (status === 'loading' || (status === 'authenticated' && isMeLoading)) {
    return <FullScreenMessage>Cargando…</FullScreenMessage>;
  }
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (mode === 'shared_device') {
    // Shared mode: no /me, and every route except /shared is blocked.
    if (location.pathname !== '/shared') return <Navigate to="/shared" replace />;
    return <Outlet />;
  }
  if (!me) {
    return (
      <FullScreenMessage>
        <div className="flex flex-col items-center gap-4">
          <Alert>No se pudo cargar tu perfil. Intenta de nuevo.</Alert>
          <Button variant="outline" onClick={() => void logout()}>
            Cerrar sesión
          </Button>
        </div>
      </FullScreenMessage>
    );
  }
  return <Outlet />;
}

/** Requires a selected working branch (must be nested inside RequireAuth). */
export function RequireBranch() {
  const { selectedBranch } = useSession();
  if (!selectedBranch) return <Navigate to="/select-branch" replace />;
  return <Outlet />;
}
