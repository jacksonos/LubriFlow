import { Button } from '@/components/ui/button';

export const PIN_LENGTH = 4;

interface PinPadProps {
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onConfirm: () => void;
}

/** Large-touch numeric pad with 4 indicator dots. */
export function PinPad({ value, disabled, onChange, onConfirm }: PinPadProps) {
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const press = (d: string) => {
    if (value.length < PIN_LENGTH) onChange(value + d);
  };
  const keyClass = 'h-20 text-3xl sm:h-24';

  return (
    <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-6">
      <div
        className="flex gap-4"
        role="img"
        aria-label={`${value.length} de ${PIN_LENGTH} dígitos`}
        data-testid="pin-dots"
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span
            key={i}
            className={`size-5 rounded-full border-2 border-primary ${i < value.length ? 'bg-primary' : ''}`}
          />
        ))}
      </div>
      <div className="grid w-full grid-cols-3 gap-3">
        {digits.map((d) => (
          <Button
            key={d}
            type="button"
            variant="outline"
            className={keyClass}
            disabled={disabled}
            onClick={() => press(d)}
          >
            {d}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          className="h-20 text-lg sm:h-24"
          disabled={disabled || value.length === 0}
          onClick={() => onChange(value.slice(0, -1))}
        >
          Borrar
        </Button>
        <Button
          type="button"
          variant="outline"
          className={keyClass}
          disabled={disabled}
          onClick={() => press('0')}
        >
          0
        </Button>
        <Button
          type="button"
          className="h-20 text-lg sm:h-24"
          disabled={disabled || value.length !== PIN_LENGTH}
          onClick={onConfirm}
        >
          Confirmar
        </Button>
      </div>
    </div>
  );
}
