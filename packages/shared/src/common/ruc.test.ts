import { describe, expect, it } from 'vitest';
import { rucSchema } from '../index.js';

describe('rucSchema', () => {
  it('accepts 11 digits', () => {
    expect(rucSchema.safeParse('20123456789').success).toBe(true);
  });
  it.each(['', '2012345678', '201234567890', '2012345678a', '20 12345678'])('rejects %j', (v) => {
    expect(rucSchema.safeParse(v).success).toBe(false);
  });
  it('rejects non-strings', () => {
    expect(rucSchema.safeParse(20123456789).success).toBe(false);
  });
});
