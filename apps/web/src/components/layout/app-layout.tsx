import { Outlet, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { roleLabel } from '@/lib/role-label';
import { useSession } from '@/features/session/session-context';

/**
 * App shell for authenticated screens with a selected branch.
 * Extension point: later screens render inside the <Outlet />; add navigation
 * links to the top bar here (see `appRoutes` in src/routes.tsx).
 */
export function AppLayout() {
  const { me, selectedBranch, logout, selectBranch } = useSession();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex flex-col">
          <span className="text-lg font-semibold">{me?.tenant.tradeName}</span>
          <span className="text-sm text-muted-foreground">
            {selectedBranch?.name} · {selectedBranch ? roleLabel(selectedBranch.role) : null}
          </span>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => {
              selectBranch(null);
              void navigate('/select-branch');
            }}
          >
            Cambiar sucursal
          </Button>
          <Button variant="ghost" onClick={() => void logout()}>
            Cerrar sesión
          </Button>
        </div>
      </header>
      <main className="flex-1 p-4">
        <Outlet />
      </main>
    </div>
  );
}
