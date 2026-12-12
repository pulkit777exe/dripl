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
import { getGoogleOAuthConfig } from '../google-config';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const error = request.nextUrl.searchParams.get('error');

  const cookieStore = await cookies();
  const cookieState = cookieStore.get('oauth_state')?.value;
  const cookieNext = cookieStore.get('oauth_next')?.value;
  const nextPath =
    cookieNext?.startsWith('/') && !cookieNext.startsWith('//') ? cookieNext : '/dashboard';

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

  let oauth: { clientId: string; clientSecret: string; frontendUrl: string; redirectUri: string };
  try {
    oauth = getGoogleOAuthConfig();
  } catch {
    logError(JSON.stringify({ level: 'error', event: 'google_oauth_not_configured' }));
    return NextResponse.redirect(new URL('/login?error=oauth_not_configured', request.url));
  }

  try {
    // Exchange authorization code for tokens
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        redirect_uri: oauth.redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenResponse.ok) {
      const errorBody = await tokenResponse.text();

      // Google's error class is the only thing that distinguishes the three real
      // causes, so surface it instead of collapsing them into one string.
      let googleError: string | undefined;
      try {
        googleError = (JSON.parse(errorBody) as { error?: string }).error;
      } catch {
        // A non-JSON body (proxy error page, for example) is itself the signal.
      }

      // `hasClientSecret` used to be reported here and was worse than useless: it
      // is true for a secret that is present and rejected, so it read as a
      // success signal. Length and the Google prefix shape actually tell you
      // something.
      const secretLooksRight = /^GOCSPX-/.test(oauth.clientSecret ?? '');

      logError(
        JSON.stringify({
          level: 'error',
          event: 'google_token_exchange_failed',
          status: tokenResponse.status,
          googleError,
          body: errorBody,
          redirectUri: oauth.redirectUri,
          clientIdPresent: !!oauth.clientId,
          clientSecretLength: oauth.clientSecret?.length ?? 0,
          clientSecretLooksWellFormed: secretLooksRight,
        })
      );

      // Keep the generic query param the UI already handles, and put the specific
      // reason in the log so a failure is diagnosable without a code change.
      return NextResponse.redirect(new URL('/login?error=token_exchange_failed', request.url));
    }

    const tokens = await tokenResponse.json();
    const idToken = tokens.id_token as string;

    // Call http-server to verify the token and create/get the user
    const authResponse = await fetch(`${apiBaseUrl()}/auth/google`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...bffClientHeaders(request.headers) },
      body: JSON.stringify({ token: idToken }),
    });

    if (!authResponse.ok) {
      logError(
        JSON.stringify({
          level: 'error',
          event: 'http_server_google_auth_failed',
          status: authResponse.status,
        })
      );
      return NextResponse.redirect(new URL('/login?error=auth_failed', request.url));
    }

    // Session transfer is only through Set-Cookie, never a browser-readable
    // response body or JavaScript-readable session cookie. Keep both an
    // app-origin HttpOnly cookie (for Next server components) and forward the
    // API-origin HttpOnly cookie (for browser-to-API requests).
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
    return NextResponse.redirect(new URL('/login?error=google_failed', request.url));
  }
}
