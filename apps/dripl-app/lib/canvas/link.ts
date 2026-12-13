export interface NormalizedLink {
  changed: boolean;
  value: string | undefined;
}

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function normalizeLinkInput(raw: string, committed: string): NormalizedLink {
  const trimmed = raw.trim();
  if (trimmed === committed) return { changed: false, value: undefined };
  if (trimmed === '') return { changed: true, value: undefined };
  return {
    changed: true,
    value: SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`,
  };
}
