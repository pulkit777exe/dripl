import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_BYTES, parseDriplDocument } from '@/utils/export/native';

const ASTRAL = '\u{1F600}';
const ASTRAL_CODE_UNITS = 2;
const ASTRAL_BYTES = 4;

const byteLengthOf = (value: string) => new TextEncoder().encode(value).byteLength;

function documentWithFiller(filler: string): string {
  return JSON.stringify({
    version: 1,
    type: 'dripl-scene',
    elements: [],
    appState: { padding: filler },
  });
}

const BASE_LENGTH = documentWithFiller('').length;

const ASTRAL_COUNT = Math.ceil((MAX_IMPORT_BYTES - BASE_LENGTH) / ASTRAL_BYTES) + 1;

function astralDocumentOfBytes(bytes: number): string {
  const astralCount = Math.floor((bytes - BASE_LENGTH) / ASTRAL_BYTES);
  const remainder = bytes - BASE_LENGTH - astralCount * ASTRAL_BYTES;
  return documentWithFiller(ASTRAL.repeat(astralCount) + 'a'.repeat(remainder));
}

describe('parseDriplDocument — the ceiling is counted in UTF-8 bytes', () => {
  it('refuses an astral document that is over the ceiling in bytes but under it in code units', () => {
    const astral = documentWithFiller(ASTRAL.repeat(ASTRAL_COUNT));

    expect(astral.length).toBeLessThan(MAX_IMPORT_BYTES);
    expect(byteLengthOf(astral)).toBeGreaterThan(MAX_IMPORT_BYTES);

    expect(() => parseDriplDocument(astral)).toThrow(/too large/i);
  });

  it('accepts an ASCII document of exactly the same length as the astral one', () => {
    const astral = documentWithFiller(ASTRAL.repeat(ASTRAL_COUNT));
    const ascii = documentWithFiller('a'.repeat(ASTRAL_COUNT * ASTRAL_CODE_UNITS));

    expect(ascii.length).toBe(astral.length);
    expect(byteLengthOf(ascii)).toBe(ascii.length);

    const result = parseDriplDocument(ascii);
    expect(result.elements).toEqual([]);
    expect(result.partial).toBe(false);
  });

  it('accepts a document of exactly the ceiling in bytes', () => {
    const atLimit = astralDocumentOfBytes(MAX_IMPORT_BYTES);
    expect(byteLengthOf(atLimit)).toBe(MAX_IMPORT_BYTES);
    expect(atLimit.length).toBeLessThan(MAX_IMPORT_BYTES);

    const result = parseDriplDocument(atLimit);
    expect(result.elements).toEqual([]);
    expect(result.partial).toBe(false);
  });

  it('refuses a document one byte over the ceiling', () => {
    const overLimit = astralDocumentOfBytes(MAX_IMPORT_BYTES + 1);
    expect(byteLengthOf(overLimit)).toBe(MAX_IMPORT_BYTES + 1);
    expect(overLimit.length).toBeLessThan(MAX_IMPORT_BYTES);

    expect(() => parseDriplDocument(overLimit)).toThrow(/too large/i);
  });

  it('refuses on measured size before parsing, so an oversized astral document is never materialised', () => {
    const oversizedGarbage = `{${ASTRAL.repeat(MAX_IMPORT_BYTES / ASTRAL_BYTES + 1)}`;
    expect(byteLengthOf(oversizedGarbage)).toBeGreaterThan(MAX_IMPORT_BYTES);
    expect(oversizedGarbage.length).toBeLessThan(MAX_IMPORT_BYTES);

    expect(() => parseDriplDocument(oversizedGarbage)).toThrow(/too large/i);

    expect(() => parseDriplDocument(`[${ASTRAL.repeat(4)}`)).toThrow(/JSON|Unexpected|JSONInput/i);
  });
});
