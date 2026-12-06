import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { roleLabel } from '@/lib/role-label';
import { useSession } from '@/features/session/session-context';
import { getBranchId } from '@/lib/api';

export function SelectBranchPage() {
  const { me, logout, selectBranch } = useSession();
  const navigate = useNavigate();
  const branches = me?.branches;

  useEffect(() => {
    if (!branches) return;
    const stored = getBranchId();
    // Drop a stored branch the user no longer has access to.
    if (stored && !branches.some((b) => b.id === stored)) selectBranch(null);
    if (branches.length === 1) {
      selectBranch(branches[0]!.id);
      void navigate('/', { replace: true });
    }
  }, [branches, selectBranch, navigate]);

  if (!branches) return null;

  if (branches.length === 0) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4 text-center">
        <p className="text-xl">No tienes sucursales asignadas</p>
        <Button variant="outline" onClick={() => void logout()}>
          Cerrar sesión
        </Button>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Selecciona una sucursal</CardTitle>
          <CardDescription>Elige dónde vas a trabajar.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-3">
            {branches.map((b) => (
              <li key={b.id}>
                <Button
                  variant="outline"
                  size="lg"
                  className="h-auto min-h-14 w-full justify-between py-3"
                  onClick={() => {
                    selectBranch(b.id);
                    void navigate('/', { replace: true });
                  }}
                >
                  <span>{b.name}</span>
                  <span className="text-sm font-normal text-muted-foreground">
                    {roleLabel(b.role)}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </main>
  );
}
