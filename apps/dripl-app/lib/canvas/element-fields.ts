import type { DriplElement } from '@dripl/common';

export const freshnessFields = new Set(['version', 'versionNonce', 'updated']);

export function fieldsEqual(a: unknown, b: unknown): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      JSON.stringify(a) === JSON.stringify(b))
  );
}

export function pickElementFields(
  element: DriplElement,
  keys: readonly string[]
): Partial<DriplElement> {
  const patch: Partial<DriplElement> = {};
  for (const key of keys) {
    if (Object.hasOwn(element, key)) patch[key] = element[key];
  }
  return patch;
}
