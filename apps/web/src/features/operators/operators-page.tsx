import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useSession } from '@/features/session/session-context';
import { roleLabel } from '@/lib/role-label';
import {
  listOperatorCandidates,
  removeOperatorPin,
  unlockOperator,
  type OperatorUser,
} from './operators-api';
import { PinDialog } from './pin-dialog';

function canManageOperators(role: string | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function OperatorsPage() {
  const { selectedBranch } = useSession();
  const branchId = selectedBranch?.id;
  const allowed = canManageOperators(selectedBranch?.role);
  const [editing, setEditing] = useState<OperatorUser | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['operator-candidates', branchId],
    queryFn: () => listOperatorCandidates(branchId!),
    enabled: allowed && !!branchId,
  });

  const action = useMutation({
    mutationFn: async (v: { kind: 'remove' | 'unlock'; user: OperatorUser }) => {
      if (v.kind === 'remove') await removeOperatorPin(v.user.id);
      else await unlockOperator(v.user.id);
    },
    onMutate: () => {
      setNotice(null);
      setFailure(null);
    },
    onSuccess: (_d, v) =>
      setNotice(v.kind === 'remove' ? 'PIN eliminado' : 'Operario desbloqueado'),
    onError: () => setFailure('No se pudo completar la acción. Intenta de nuevo'),
  });

  if (!allowed) {
    return (
      <section className="mx-auto max-w-3xl py-8">
        <Alert>No tienes permiso para administrar PIN de operarios.</Alert>
      </section>
    );
  }

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4 py-8">
      <h1 className="text-3xl font-bold tracking-tight">PIN de operarios</h1>
      {notice ? (
        <p role="status" className="rounded-md border border-border bg-muted p-4 text-base">
          {notice}
        </p>
      ) : null}
      {failure ? <Alert>{failure}</Alert> : null}
      {query.isPending ? <p className="text-muted-foreground">Cargando…</p> : null}
      {query.isError ? <Alert>No se pudo cargar la lista de usuarios.</Alert> : null}
      {query.data?.length === 0 ? (
        <p className="text-muted-foreground">No hay operarios en esta sucursal.</p>
      ) : null}
      {query.data?.map((user) => (
        <Card key={user.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-col">
            <span className="text-lg font-medium">{user.name}</span>
            <span className="text-sm text-muted-foreground">
              {user.branchRoles.map(roleLabel).join(', ')}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              aria-label={`Asignar o cambiar PIN de ${user.name}`}
              onClick={() => {
                setNotice(null);
                setEditing(user);
              }}
            >
              Asignar / Cambiar PIN
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Quitar PIN de ${user.name}`}
              onClick={() => action.mutate({ kind: 'remove', user })}
            >
              Quitar PIN
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={`Desbloquear a ${user.name}`}
              onClick={() => action.mutate({ kind: 'unlock', user })}
            >
              Desbloquear
            </Button>
          </div>
        </Card>
      ))}
      {editing ? (
        <PinDialog
          user={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setNotice('PIN guardado');
          }}
        />
      ) : null}
    </section>
  );
}
