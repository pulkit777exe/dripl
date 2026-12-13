export function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(values: Array<string | undefined>): string[] {
  return values
    .flatMap(value => value?.split(',') ?? [])
    .map(entry => normalizeOrigin(entry.trim()))
    .filter((value): value is string => value !== null);
}
