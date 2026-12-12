import { bffClientHeaders } from '@/lib/server/bff-client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiBaseUrl, apiCsrfUrl } from '@/lib/server/api-base-url';
import { hasAllowedOrigin } from '@/lib/server/origin';
import { readRequestBody, RequestBodyTooLargeError } from '@/lib/server/requestBody';
import {
  SESSION_COOKIE,
  namedSetCookie,
  requestIsSecure,
  setCookieValue,
  setHttpOnlySessionCookie,
} from '@/lib/server/session-cookie';

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(512),
});

function unauthorizedResponse() {
  return NextResponse.json(
    { error: 'INVALID_CREDENTIALS', message: 'Invalid email or password', statusCode: 401 },
    { status: 401 }
  );
}

export async function POST(request: NextRequest) {
  if (!hasAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  let rawBody: string;
  try {
    rawBody = await readRequestBody(request, 10_000);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Invalid login payload' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid login payload' }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid login payload' }, { status: 400 });
  }

  const apiUrl = apiBaseUrl();
  const clientHeaders = bffClientHeaders(request.headers);
  try {
    const csrfResponse = await fetch(apiCsrfUrl(), {
      method: 'GET',
      redirect: 'error',
      headers: clientHeaders,
      cache: 'no-store',
    });
    if (!csrfResponse.ok) {
      return NextResponse.json({ error: 'Unable to initialize security token' }, { status: 503 });
    }
    const csrfPayload = (await csrfResponse.json()) as { token?: string };
    if (!csrfPayload.token) {
      return NextResponse.json({ error: 'Unable to initialize security token' }, { status: 503 });
    }

    const authResponse = await fetch(`${apiUrl}/auth/login`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...clientHeaders,
        'content-type': 'application/json',
        'x-csrf-token': csrfPayload.token,
        cookie: `csrf-token=${encodeURIComponent(csrfPayload.token)}`,
      },
      body: JSON.stringify(parsed.data),
      cache: 'no-store',
    });

    if (authResponse.status === 401) return unauthorizedResponse();
    if (authResponse.status === 429) {
      const errorBody = (await authResponse.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      return NextResponse.json(
        {
          error: errorBody.error ?? 'ACCOUNT_LOCKED',
          message: errorBody.message ?? 'Too many failed attempts. Try again later.',
          statusCode: 429,
        },
        {
          status: 429,
          headers: authResponse.headers.get('retry-after')
            ? { 'Retry-After': authResponse.headers.get('retry-after')! }
            : undefined,
        }
      );
    }
    if (authResponse.status === 400) {
      return NextResponse.json({ error: 'Invalid login payload' }, { status: 400 });
    }
    if (!authResponse.ok) {
      return NextResponse.json({ error: 'Unable to sign in' }, { status: authResponse.status });
    }

    const payload = (await authResponse.json()) as { user?: unknown };
    if (!payload.user) {
      return NextResponse.json({ error: 'Invalid login response' }, { status: 503 });
    }

    const sessionSetCookie = namedSetCookie(authResponse.headers, SESSION_COOKIE);
    const sessionToken = sessionSetCookie ? setCookieValue(sessionSetCookie, SESSION_COOKIE) : null;
    if (!sessionSetCookie || !sessionToken) {
      return NextResponse.json({ error: 'Invalid login session response' }, { status: 503 });
    }

    const response = NextResponse.json({ user: payload.user });
    const secure = requestIsSecure(request);

    // Browser-facing cookie on the Next.js origin for server components.
    setHttpOnlySessionCookie(response, sessionToken, { secure });

    return response;
  } catch {
    return NextResponse.json({ error: 'Unable to sign in' }, { status: 503 });
  }
}
