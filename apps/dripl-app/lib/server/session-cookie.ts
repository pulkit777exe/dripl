import type { NextResponse } from 'next/server';

export const SESSION_COOKIE = 'dripl-session';

export interface SessionCookieOptions {
  secure: boolean;
  maxAgeSeconds?: number;
  clear?: boolean;
}

export function responseSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') return withGetSetCookie.getSetCookie();

  const raw = headers.get('set-cookie');
  return raw ? [raw] : [];
}

export function namedSetCookie(headers: Headers, name: string): string | null {
  const prefix = `${name}=`;
  return responseSetCookies(headers).find(cookie => cookie.startsWith(prefix)) ?? null;
}

export function setCookieValue(setCookie: string, name: string): string | null {
  const match = setCookie.match(/^([^=]+)=([^;]*)/);
  if (!match || match[1] !== name || !match[2]) return null;
  try {
    return decodeURIComponent(match[2]);
  } catch {
    return match[2];
  }
}

export function setHttpOnlySessionCookie(
  response: NextResponse,
  value: string,
  options: SessionCookieOptions
): void {
  response.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true,
    secure: options.secure,
    sameSite: 'lax',
    path: '/',
    maxAge: options.clear ? 0 : (options.maxAgeSeconds ?? 7 * 24 * 60 * 60),
  });
}

export function requestIsSecure(request: {
  headers: Headers;
  nextUrl?: { protocol?: string };
}): boolean {
  const forwardedProtocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const configuredFrontend =
    process.env.NEXT_PUBLIC_APP_URL ?? process.env.FRONTEND_URL ?? process.env.APP_URL ?? '';
  const isLocalFrontend = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(
    configuredFrontend
  );
  return (
    request.nextUrl?.protocol === 'https:' ||
    forwardedProtocol === 'https' ||
    configuredFrontend.startsWith('https://') ||
    (process.env.NODE_ENV === 'production' && !isLocalFrontend)
  );
}
