import { describe, expect, it } from 'vitest';

import { timingSafeEqualString } from './compare';

describe('timingSafeEqualString', () => {
  it('accepts identical strings', () => {
    expect(timingSafeEqualString('same', 'same')).toBe(true);
    expect(timingSafeEqualString('', '')).toBe(true);
  });

  it('rejects strings differing anywhere, including the last byte', () => {
    expect(timingSafeEqualString('abc', 'abd')).toBe(false);
    expect(timingSafeEqualString('abcdef', 'abcdeX')).toBe(false);
    expect(timingSafeEqualString('', 'a')).toBe(false);
  });

  it('rejects unequal lengths without throwing', () => {
    expect(timingSafeEqualString('short', 'longer-value')).toBe(false);
    expect(timingSafeEqualString('longer-value', 'short')).toBe(false);
  });

  it('compares by UTF-8 bytes, so a multi-byte tail cannot collide', () => {
    expect(timingSafeEqualString('abé', 'abê')).toBe(false);
  });
});
