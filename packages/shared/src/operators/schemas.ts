import { z } from 'zod';
import { uuidSchema } from '../common/uuid.js';

const FOUR_DIGITS = /^[0-9]{4}$/;

function isTrivialPin(pin: string): boolean {
  const d = [...pin].map(Number);
  if (d.every((x) => x === d[0])) return true;
  // Straight sequences only; wrap-around (e.g. 8901, 2109) is NOT considered trivial.
  const steps = d.slice(1).map((x, i) => x - d[i]!);
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

/** Exactly 4 ASCII digits, not one repeated digit, not a straight ascending/descending run. */
export const pinSchema = z
  .string()
  .regex(FOUR_DIGITS, 'PIN must be exactly 4 digits')
  .refine((pin) => !isTrivialPin(pin), 'PIN is too easy to guess');

export const setPinRequestSchema = z.object({ pin: pinSchema });
export type SetPinRequest = z.infer<typeof setPinRequestSchema>;

/** No triviality check at identify time: a stored PIN already passed it, and we must not leak policy. */
export const identifyRequestSchema = z.object({
  userId: uuidSchema,
  pin: z.string().regex(FOUR_DIGITS, 'PIN must be exactly 4 digits'),
});
export type IdentifyRequest = z.infer<typeof identifyRequestSchema>;

export const identifyResponseSchema = z.object({
  assertion: z.string().min(1),
  /** Assertion lifetime in seconds. */
  expiresIn: z.number().int().positive(),
  operator: z.object({ id: uuidSchema, name: z.string() }),
});
export type IdentifyResponse = z.infer<typeof identifyResponseSchema>;

export const operatorListItemSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  locked: z.boolean(),
});
export type OperatorListItem = z.infer<typeof operatorListItemSchema>;
