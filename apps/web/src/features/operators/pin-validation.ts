import { pinSchema } from '@lubriflow/shared';

export const PIN_LENGTH_MESSAGE = 'El PIN debe tener 4 dígitos';
export const PIN_TRIVIAL_MESSAGE = 'El PIN es muy fácil de adivinar (evita 1234 o 1111)';
export const PIN_MISMATCH_MESSAGE = 'Los PIN no coinciden';

/** Returns a Spanish error message, or null when the PIN and its confirmation are valid. */
export function validatePin(pin: string, confirmation: string): string | null {
  const parsed = pinSchema.safeParse(pin);
  if (!parsed.success) {
    const trivial = /^[0-9]{4}$/.test(pin);
    return trivial ? PIN_TRIVIAL_MESSAGE : PIN_LENGTH_MESSAGE;
  }
  if (pin !== confirmation) return PIN_MISMATCH_MESSAGE;
  return null;
}
