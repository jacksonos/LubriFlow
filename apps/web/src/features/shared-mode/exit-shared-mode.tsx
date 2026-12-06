import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { loginRequestSchema } from '@lubriflow/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { exitSharedMode } from '@/lib/api';
import { setOperatorAssertion } from './assertion-store';
import { exitErrorMessage } from './errors';

/** Owner/admin re-authentication that converts the device back to user mode. */
export function ExitSharedModeForm({ onCancel }: { onCancel: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginRequestSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError('Ingresa el correo y la contraseña de un administrador');
      return;
    }
    setSubmitting(true);
    try {
      await exitSharedMode(parsed.data);
      setOperatorAssertion(null);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      void navigate('/', { replace: true });
    } catch (err) {
      setError(exitErrorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <CardTitle>Salir del modo operarios</CardTitle>
        <CardDescription>
          Ingresa el correo y la contraseña de un propietario o administrador de esta sucursal.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exit-email">Correo</Label>
            <Input
              id="exit-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="exit-password">Contraseña</Label>
            <Input
              id="exit-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button type="submit" size="lg" disabled={submitting} className="flex-1">
              Salir del modo operarios
            </Button>
            <Button type="button" size="lg" variant="outline" onClick={onCancel} className="flex-1">
              Cancelar
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
