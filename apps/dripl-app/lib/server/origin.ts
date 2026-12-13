import type { NextRequest } from 'next/server';
import { normalizeOrigin, parseAllowedOrigins } from '@dripl/utils/origin';

export { normalizeOrigin };

export function getAllowedOrigins(request: NextRequest): Set<string> {
  const configured = parseAllowedOrigins([
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.FRONTEND_URL,
  ]);

  if (configured.length > 0) return new Set(configured);

  if (process.env.NODE_ENV === 'production') return new Set();
  const requestOrigin = normalizeOrigin(request.nextUrl.origin);
  return requestOrigin ? new Set([requestOrigin]) : new Set();
}

export function hasAllowedOrigin(request: NextRequest): boolean {
  const origin = normalizeOrigin(request.headers.get('origin'));
  return origin !== null && getAllowedOrigins(request).has(origin);
}
