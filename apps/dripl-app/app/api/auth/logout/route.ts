import { bffClientHeaders } from '@/lib/server/bff-client';
import { NextRequest, NextResponse } from 'next/server';
import { apiBaseUrl } from '@/lib/server/api-base-url';
import { hasAllowedOrigin } from '@/lib/server/origin';
import {
  SESSION_COOKIE,
  requestIsSecure,
  setHttpOnlySessionCookie,
} from '@/lib/server/session-cookie';

export async function POST(request: NextRequest) {
  if (!hasAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const apiUrl = apiBaseUrl();
  const sessionToken = request.cookies.get(SESSION_COOKIE)?.value;
  const csrfToken = crypto.randomUUID();

  try {
    await fetch(`${apiUrl}/auth/logout`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...bffClientHeaders(request.headers),
        'x-csrf-token': csrfToken,
        cookie: `csrf-token=${csrfToken}`,
        ...(sessionToken ? { authorization: `Bearer ${sessionToken}` } : {}),
      },
      cache: 'no-store',
    });
    const response = NextResponse.json({ ok: true });
    const secure = requestIsSecure(request);
    setHttpOnlySessionCookie(response, '', { secure, clear: true });
    return response;
  } catch {
    const response = NextResponse.json({ ok: true });
    setHttpOnlySessionCookie(response, '', { secure: requestIsSecure(request), clear: true });
    return response;
  }
}
