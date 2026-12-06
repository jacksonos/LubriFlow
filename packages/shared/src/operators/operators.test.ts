import { describe, expect, it } from 'vitest';
import { identifyRequestSchema, pinSchema } from './schemas.js';

describe('pinSchema', () => {
  it('Non-numeric or wrong-length PIN is rejected', () => {
    for (const p of ['12a4', '123', '12345', ' 1234', '1234 ', '', '١٢٣٤'])
      expect(pinSchema.safeParse(p).success, p).toBe(false);
  });

  it('Trivial PINs are rejected', () => {
    const trivial = [
      ...Array.from({ length: 10 }, (_, i) => String(i).repeat(4)),
      '0123',
      '1234',
      '2345',
      '3456',
      '4567',
      '5678',
      '6789',
      '9876',
      '8765',
      '7654',
      '6543',
      '5432',
      '4321',
      '3210',
    ];
    for (const p of trivial) expect(pinSchema.safeParse(p).success, p).toBe(false);
  });

  it('accepts non-trivial PINs (wrap-around is allowed)', () => {
    for (const p of ['4821', '1357', '8901', '1122', '0000'.replace('0000', '2580')])
      expect(pinSchema.safeParse(p).success, p).toBe(true);
  });
});

describe('identifyRequestSchema', () => {
  it('does not apply the triviality check', () => {
    const userId = '0190f3a2-7b1c-7000-8000-000000000000';
    expect(identifyRequestSchema.safeParse({ userId, pin: '1234' }).success).toBe(true);
    expect(identifyRequestSchema.safeParse({ userId, pin: '12a4' }).success).toBe(false);
  });
});
