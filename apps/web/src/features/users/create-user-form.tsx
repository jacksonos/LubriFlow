import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createUserRequestSchema, type Role } from '@lubriflow/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { roleLabel } from '@/lib/role-label';
import { createUser } from './users-api';
import { usersErrorMessage } from './users-errors';

const ADMIN_ROLES: Role[] = ['cashier', 'technician', 'washer'];
const OWNER_ROLES: Role[] = ['admin', ...ADMIN_ROLES];

export function CreateUserForm({
  branchId,
  actorRole,
}: {
  branchId: string;
  actorRole: 'owner' | 'admin';
}) {
  const queryClient = useQueryClient();
  const options = actorRole === 'owner' ? OWNER_ROLES : ADMIN_ROLES;
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('cashier');
  const [pinOnly, setPinOnly] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const operatorRole = role === 'technician' || role === 'washer';
  const noAccount = operatorRole && pinOnly;

  const mutation = useMutation({
    mutationFn: createUser,
    onSuccess: async () => {
      setName('');
      setEmail('');
      setPassword('');
      setError(null);
      await queryClient.invalidateQueries({ queryKey: ['users', branchId] });
    },
    onError: (e) => setError(usersErrorMessage(e)),
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = createUserRequestSchema.safeParse({
      name,
      email: noAccount ? null : email,
      password: noAccount ? null : password,
      roles: [{ role, branchId }],
    });
    if (!parsed.success) {
      const paths = parsed.error.issues.map((i) => i.path[0]);
      if (paths.includes('name')) setError('Ingresa el nombre del usuario');
      else if (paths.includes('email')) setError('Ingresa un correo válido');
      else if (paths.includes('password')) {
        setError('La contraseña debe tener al menos 10 caracteres');
      } else setError('Los datos ingresados no son válidos');
      return;
    }
    setError(null);
    mutation.mutate(parsed.data);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-2">
        <Label htmlFor="user-name">Nombre</Label>
        <Input id="user-name" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="user-role">Rol</Label>
        <select
          id="user-role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
          className="h-12 rounded-md border border-input bg-background px-3 text-base"
        >
          {options.map((r) => (
            <option key={r} value={r}>
              {roleLabel(r)}
            </option>
          ))}
        </select>
      </div>
      {operatorRole ? (
        <label className="flex items-center gap-2 text-base">
          <input
            type="checkbox"
            checked={pinOnly}
            onChange={(e) => setPinOnly(e.target.checked)}
            className="size-5"
          />
          Sin correo (solo PIN)
        </label>
      ) : null}
      {noAccount ? null : (
        <>
          <div className="flex flex-col gap-2">
            <Label htmlFor="user-email">Correo</Label>
            <Input
              id="user-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="user-password">Contraseña</Label>
            <Input
              id="user-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </>
      )}
      {error ? <Alert>{error}</Alert> : null}
      <Button type="submit" disabled={mutation.isPending}>
        Crear usuario
      </Button>
    </form>
  );
}
