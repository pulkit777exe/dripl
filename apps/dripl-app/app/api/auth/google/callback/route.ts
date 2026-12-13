import { authReturnPath } from '@/lib/auth-return-path';
import { bffClientHeaders } from '@/lib/server/bff-client';
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { logError } from '@dripl/common';
import { timingSafeEqualString } from '@dripl/utils';
import {
  SESSION_COOKIE,
  namedSetCookie,
  requestIsSecure,
  setCookieValue,
  setHttpOnlySessionCookie,
} from '@/lib/server/session-cookie';
import { apiBaseUrl } from '@/lib/server/api-base-url';
import { googleCallbackUrl } from '../google-config';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const error = request.nextUrl.searchParams.get('error');

  const cookieStore = await cookies();
  const cookieState = cookieStore.get('oauth_state')?.value;
  const nextPath = authReturnPath(cookieStore.get('oauth_next')?.value);

  // Clear the state cookies regardless of outcome
  cookieStore.delete('oauth_state');
  cookieStore.delete('oauth_next');

  if (error) {
    return NextResponse.redirect(new URL(`/login?error=google_${error}`, request.url));
  }

  if (!state || !cookieState || !timingSafeEqualString(cookieState, state)) {
    return NextResponse.redirect(new URL('/login?error=invalid_state', request.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=missing_code', request.url));
  }

  try {
    const authResponse = await fetch(`${apiBaseUrl()}/auth/google`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...bffClientHeaders(request.headers) },
      body: JSON.stringify({ code, redirectUri: googleCallbackUrl().href }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });

    if (!authResponse.ok) {
      logError(
        JSON.stringify({
          level: 'error',
          event: 'http_server_google_auth_failed',
          status: authResponse.status,
        })
      );
      const body = await authResponse.json().catch(() => null);
      let errorCode = 'auth_failed';
      if (body?.error === 'GOOGLE_TOKEN_EXCHANGE_FAILED') errorCode = 'token_exchange_failed';
      else if (body?.error === 'GOOGLE_NOT_CONFIGURED') errorCode = 'oauth_not_configured';
      else if (authResponse.status === 429) errorCode = 'google_rate_limited';
      else if (authResponse.status >= 500) errorCode = 'google_unavailable';
      return NextResponse.redirect(new URL(`/login?error=${errorCode}`, request.url));
    }

    const sessionSetCookie = namedSetCookie(authResponse.headers, SESSION_COOKIE);
    const sessionToken = sessionSetCookie ? setCookieValue(sessionSetCookie, SESSION_COOKIE) : null;
    if (!sessionSetCookie || !sessionToken) {
      logError(JSON.stringify({ level: 'error', event: 'google_session_cookie_missing' }));
      return NextResponse.redirect(new URL('/login?error=auth_failed', request.url));
    }

    const redirectUrl = new URL(nextPath, request.url);
    const response = NextResponse.redirect(redirectUrl);
    setHttpOnlySessionCookie(response, sessionToken, { secure: requestIsSecure(request) });

    return response;
  } catch (err) {
    logError(
      JSON.stringify({
        level: 'error',
        event: 'google_oauth_callback_error',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return NextResponse.redirect(new URL('/login?error=google_unavailable', request.url));
  }
}
