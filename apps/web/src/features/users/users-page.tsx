import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from '@/features/session/session-context';
import { roleLabel } from '@/lib/role-label';
import { CreateUserForm } from './create-user-form';
import { deactivateUser, listUsers, removeUserRole, type UserView } from './users-api';
import { usersErrorMessage } from './users-errors';

export function UsersPage() {
  const { selectedBranch } = useSession();
  const queryClient = useQueryClient();
  const branchId = selectedBranch?.id ?? '';
  const [confirming, setConfirming] = useState<UserView | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const users = useQuery({
    queryKey: ['users', branchId],
    queryFn: listUsers,
    enabled: !!branchId,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['users', branchId] });
  const removeRole = useMutation({
    mutationFn: (v: { userId: string; roleId: string }) => removeUserRole(v.userId, v.roleId),
    onSuccess: () => {
      setActionError(null);
      return invalidate();
    },
    onError: (e) => setActionError(usersErrorMessage(e)),
  });
  const deactivate = useMutation({
    mutationFn: (userId: string) => deactivateUser(userId),
    onSuccess: () => {
      setActionError(null);
      setConfirming(null);
      return invalidate();
    },
    onError: (e) => {
      setConfirming(null);
      setActionError(usersErrorMessage(e));
    },
  });

  if (!selectedBranch || (selectedBranch.role !== 'owner' && selectedBranch.role !== 'admin')) {
    return null;
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Usuarios</h1>
      <Card>
        <CardHeader>
          <CardTitle>Nuevo usuario</CardTitle>
        </CardHeader>
        <CardContent>
          <CreateUserForm branchId={selectedBranch.id} actorRole={selectedBranch.role} />
        </CardContent>
      </Card>
      {actionError ? <Alert>{actionError}</Alert> : null}
      {confirming ? (
        <div
          role="alertdialog"
          aria-label="Confirmar desactivación"
          className="flex flex-col gap-3 rounded-md border border-border bg-background p-4"
        >
          <p>¿Desactivar a {confirming.name}? Se cerrarán sus sesiones.</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setConfirming(null)}>
              Cancelar
            </Button>
            <Button
              disabled={deactivate.isPending}
              onClick={() => deactivate.mutate(confirming.id)}
            >
              Confirmar
            </Button>
          </div>
        </div>
      ) : null}
      {users.isLoading ? <p>Cargando…</p> : null}
      {users.isError ? <Alert>No se pudo cargar la lista de usuarios.</Alert> : null}
      {users.data?.length === 0 ? <p>No hay usuarios.</p> : null}
      <ul className="flex flex-col gap-3">
        {users.data?.map((u) => (
          <li key={u.id} className="rounded-md border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="font-medium">{u.name}</span>
                <span className="text-sm text-muted-foreground">{u.email ?? 'Sin cuenta'}</span>
              </div>
              <span className="text-sm">{u.status === 'active' ? 'Activo' : 'Inactivo'}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {u.roles.map((r) => (
                <span key={r.id} className="flex items-center gap-1 rounded bg-muted px-2 py-1">
                  {roleLabel(r.role)}
                  <Button
                    variant="ghost"
                    aria-label={`Quitar rol ${roleLabel(r.role)} de ${u.name}`}
                    disabled={removeRole.isPending}
                    onClick={() => removeRole.mutate({ userId: u.id, roleId: r.id })}
                  >
                    Quitar
                  </Button>
                </span>
              ))}
            </div>
            {u.status === 'active' ? (
              <Button
                variant="outline"
                className="mt-2"
                aria-label={`Desactivar a ${u.name}`}
                onClick={() => setConfirming(u)}
              >
                Desactivar
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
