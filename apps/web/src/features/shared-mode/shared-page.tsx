import { useEffect, useState } from 'react';
import { Navigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { identifyOperator, listOperators } from '@/lib/api';
import { useSession } from '@/features/session/session-context';
import type { OperatorListItem } from '@lubriflow/shared';
import { setOperatorAssertion, useOperatorAssertion } from './assertion-store';
import { identifyErrorMessage } from './errors';
import { ExitSharedModeForm } from './exit-shared-mode';
import { PinPad } from './pin-pad';

function Countdown({ expiresAt, onExpire }: { expiresAt: number; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const remaining = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  useEffect(() => {
    if (remaining === 0) onExpire();
  }, [remaining, onExpire]);
  return <span data-testid="countdown">{remaining} s</span>;
}

function Identified() {
  const { operator, expiresAt, clear } = useOperatorAssertion();
  if (!operator || expiresAt === null) return null;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-6 text-center">
      <p className="text-3xl font-semibold">Identificado: {operator.name}</p>
      <p className="text-xl text-muted-foreground">
        Tiempo restante: <Countdown expiresAt={expiresAt} onExpire={clear} />
      </p>
      <Button size="lg" className="h-20 w-full text-2xl" onClick={clear}>
        Hecho
      </Button>
    </div>
  );
}

function OperatorPicker({ onSelect }: { onSelect: (op: OperatorListItem) => void }) {
  const query = useQuery({ queryKey: ['shared-operators'], queryFn: listOperators });
  if (query.isPending) return <p className="text-center text-lg">Cargando operarios…</p>;
  if (query.isError) {
    return <Alert>No se pudo cargar la lista de operarios. Intenta de nuevo.</Alert>;
  }
  if (query.data.length === 0) {
    return <p className="text-center text-lg">No hay operarios con PIN en esta sucursal.</p>;
  }
  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
      {query.data.map((op) => (
        <Button
          key={op.id}
          variant="outline"
          disabled={op.locked}
          onClick={() => onSelect(op)}
          className="h-28 flex-col text-2xl whitespace-normal"
        >
          <span>{op.name}</span>
          {op.locked ? <span className="text-base text-destructive">Bloqueado</span> : null}
        </Button>
      ))}
    </div>
  );
}

function PinEntry({
  operator,
  onBack,
  onIdentified,
}: {
  operator: OperatorListItem;
  onBack: () => void;
  onIdentified: () => void;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function confirm() {
    setError(null);
    setSubmitting(true);
    try {
      const res = await identifyOperator({ userId: operator.id, pin });
      setOperatorAssertion({
        assertion: res.assertion,
        operator: res.operator,
        expiresAt: Date.now() + res.expiresIn * 1000,
      });
      onIdentified();
    } catch (err) {
      setError(identifyErrorMessage(err));
      setPin('');
      setSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-6">
      <p className="text-2xl font-semibold">{operator.name}</p>
      <p className="text-lg text-muted-foreground">Ingresa tu PIN</p>
      {error ? <Alert className="w-full max-w-sm text-center">{error}</Alert> : null}
      <PinPad
        value={pin}
        disabled={submitting}
        onChange={setPin}
        onConfirm={() => void confirm()}
      />
      <Button variant="ghost" size="lg" onClick={onBack} disabled={submitting}>
        Elegir otro operario
      </Button>
    </div>
  );
}

export function SharedPage() {
  const { status, mode } = useSession();
  const { operator: identified } = useOperatorAssertion();
  const [selected, setSelected] = useState<OperatorListItem | null>(null);
  const [exiting, setExiting] = useState(false);

  if (status === 'authenticated' && mode !== 'shared_device') return <Navigate to="/" replace />;

  let content;
  if (exiting) {
    content = <ExitSharedModeForm onCancel={() => setExiting(false)} />;
  } else if (identified) {
    content = <Identified />;
  } else if (selected) {
    content = (
      <PinEntry
        operator={selected}
        onBack={() => setSelected(null)}
        onIdentified={() => setSelected(null)}
      />
    );
  } else {
    content = <OperatorPicker onSelect={setSelected} />;
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h1 className="text-xl font-semibold sm:text-2xl">¿Quién eres?</h1>
        {exiting ? null : (
          <Button variant="outline" onClick={() => setExiting(true)}>
            Salir del modo operarios
          </Button>
        )}
      </header>
      <main className="flex-1 p-4 sm:p-8">{content}</main>
    </div>
  );
}
