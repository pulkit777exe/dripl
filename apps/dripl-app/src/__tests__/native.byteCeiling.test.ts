import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_BYTES, parseDriplDocument } from '@/utils/export/native';

function documentOfLength(length: number): string {
  const base = JSON.stringify({ version: 1, type: 'dripl-scene', elements: [], appState: {} });
  expect(base.length).toBeLessThanOrEqual(length);
  return base + ' '.repeat(length - base.length);
}

describe('parseDriplDocument — the byte ceiling', () => {
  it('rejects a document one character over the ceiling', () => {
    expect(() => parseDriplDocument(documentOfLength(MAX_IMPORT_BYTES + 1))).toThrow(/too large/i);
  });

  it('accepts a document of exactly the ceiling', () => {
    const result = parseDriplDocument(documentOfLength(MAX_IMPORT_BYTES));
    expect(result.elements).toEqual([]);
    expect(result.partial).toBe(false);
    expect(result.dropped).toBe(0);
  });

  it('rejects on size before parsing, so an oversized document is never materialised', () => {
    const oversizedGarbage = '{'.padEnd(MAX_IMPORT_BYTES + 1, 'x');
    expect(() => parseDriplDocument(oversizedGarbage)).toThrow(/too large/i);
    expect(() => parseDriplDocument('{'.padEnd(MAX_IMPORT_BYTES, 'x'))).toThrow(
      /JSON|Unexpected|JSONInput/i
    );
  });

  it('measures length in characters, not bytes, so multi-byte content is bounded by string length', () => {
    const half = Math.ceil(MAX_IMPORT_BYTES / 2) + 1;
    const astral = '\u{1F600}'.repeat(half);
    expect(astral.length).toBeGreaterThan(MAX_IMPORT_BYTES);
    expect(() => parseDriplDocument(astral)).toThrow(/too large/i);
  });
});
