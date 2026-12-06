import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api';
import { setOperatorPin, type OperatorUser } from './operators-api';
import { validatePin } from './pin-validation';

interface Props {
  user: OperatorUser;
  onClose: () => void;
  onSaved: () => void;
}

export function PinDialog({ user, onClose, onSaved }: Props) {
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const message = validatePin(pin, confirmation);
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await setOperatorPin(user.id, pin);
      setPin('');
      setConfirmation('');
      onSaved();
    } catch (err) {
      setError(
        err instanceof ApiError && err.statusCode === 404
          ? 'Este usuario ya no puede recibir un PIN en esta sucursal'
          : 'No se pudo guardar el PIN. Intenta de nuevo',
      );
    } finally {
      setSaving(false);
    }
  }

  const digits = (setter: (v: string) => void) => (e: { target: { value: string } }) =>
    setter(e.target.value.replace(/\D/g, '').slice(0, 4));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`PIN de ${user.name}`}
        onSubmit={(e) => void submit(e)}
        className="flex w-full max-w-sm flex-col gap-4 rounded-lg bg-background p-6 shadow-lg"
      >
        <h2 className="text-xl font-semibold">PIN de {user.name}</h2>
        <div className="flex flex-col gap-2">
          <Label htmlFor="pin">PIN (4 dígitos)</Label>
          <Input
            id="pin"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={pin}
            onChange={digits(setPin)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="pin-confirmation">Confirmar PIN</Label>
          <Input
            id="pin-confirmation"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={confirmation}
            onChange={digits(setConfirmation)}
          />
        </div>
        {error ? <Alert>{error}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={saving}>
            Guardar
          </Button>
        </div>
      </form>
    </div>
  );
}
