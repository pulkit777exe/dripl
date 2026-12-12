import { bffClientHeaders } from '@/lib/server/bff-client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiBaseUrl } from '@/lib/server/api-base-url';
import { hasAllowedOrigin } from '@/lib/server/origin';
import { readRequestBody, RequestBodyTooLargeError } from '@/lib/server/requestBody';
import {
  SESSION_COOKIE,
  namedSetCookie,
  requestIsSecure,
  setCookieValue,
  setHttpOnlySessionCookie,
} from '@/lib/server/session-cookie';

const googleLoginSchema = z.object({ token: z.string().min(1).max(8192) });

export async function POST(request: NextRequest) {
  if (!hasAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = JSON.parse(await readRequestBody(request, 10_000));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
    return NextResponse.json({ error: 'No token provided' }, { status: 400 });
  }

  const parsed = googleLoginSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'No token provided' }, { status: 400 });

  try {
    const authResponse = await fetch(`${apiBaseUrl()}/auth/google`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...bffClientHeaders(request.headers) },
      body: JSON.stringify({ token: parsed.data.token }),
      cache: 'no-store',
    });

    if (authResponse.status === 429) {
      return NextResponse.json({ error: 'Rate limited' }, { status: 429 });
    }
    if (!authResponse.ok) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });

    const payload = (await authResponse.json()) as { user?: unknown };
    if (!payload.user)
      return NextResponse.json({ error: 'Invalid login response' }, { status: 503 });

    const sessionSetCookie = namedSetCookie(authResponse.headers, SESSION_COOKIE);
    const sessionToken = sessionSetCookie ? setCookieValue(sessionSetCookie, SESSION_COOKIE) : null;
    if (!sessionSetCookie || !sessionToken) {
      return NextResponse.json({ error: 'Invalid login session response' }, { status: 503 });
    }

    const response = NextResponse.json({ user: payload.user });
    setHttpOnlySessionCookie(response, sessionToken, { secure: requestIsSecure(request) });
    return response;
  } catch {
    return NextResponse.json({ error: 'Unable to sign in' }, { status: 503 });
  }
}
