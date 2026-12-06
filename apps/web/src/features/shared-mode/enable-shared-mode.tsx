import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { enableSharedMode } from '@/lib/api';

/** Header action (owner/admin) that converts this tablet to shared operator mode. */
export function EnableSharedModeButton() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await enableSharedMode();
      void navigate('/shared', { replace: true });
    } catch {
      setError('No se pudo activar el modo operarios. Intenta de nuevo.');
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Activar modo operarios
      </Button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="enable-shared-title"
        >
          <div className="flex w-full max-w-md flex-col gap-4 rounded-lg bg-background p-6 shadow-lg">
            <h2 id="enable-shared-title" className="text-xl font-semibold">
              ¿Activar modo operarios?
            </h2>
            <p className="text-base text-muted-foreground">
              Esta tablet solo mostrará la lista de operarios. Para volver al modo normal se
              necesitará el correo y la contraseña de un administrador. Tu sesión actual se cerrará.
            </p>
            {error ? <Alert>{error}</Alert> : null}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button className="flex-1" disabled={busy} onClick={() => void confirm()}>
                Activar
              </Button>
              <Button
                className="flex-1"
                variant="outline"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                Cancelar
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
