import { z } from 'zod';

/** Peruvian RUC: exactly 11 digits. */
export const rucSchema = z.string().regex(/^\d{11}$/, 'RUC must be exactly 11 digits');

export type Ruc = z.infer<typeof rucSchema>;
