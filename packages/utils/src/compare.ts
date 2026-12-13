import { timingSafeEqual } from 'node:crypto';

export function timingSafeEqualString(expected: string, provided: string): boolean {
  if (expected.length !== provided.length) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}
