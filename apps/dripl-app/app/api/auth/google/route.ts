import { authReturnPath } from '@/lib/auth-return-path';
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { logError } from '@dripl/common';
import { getGoogleClientId, googleCallbackUrl } from './google-config';

export async function GET(request: NextRequest) {
  let clientId: string | null;
  try {
    clientId = await getGoogleClientId();
  } catch (error) {
    logError(
      JSON.stringify({
        level: 'error',
        event: 'google_oauth_config_unavailable',
        error: String(error),
      })
    );
    return NextResponse.redirect(new URL('/login?error=google_unavailable', request.url));
  }
  if (!clientId) {
    logError(JSON.stringify({ level: 'error', event: 'google_oauth_not_configured' }));
    return NextResponse.redirect(new URL('/login?error=oauth_not_configured', request.url));
  }
  const callbackUrl = googleCallbackUrl();
  const state = crypto.randomUUID();
  const nextPath = authReturnPath(request.nextUrl.searchParams.get('next'));

  const cookieStore = await cookies();
  cookieStore.set('oauth_state', state, {
    httpOnly: true,
    maxAge: 600, // 10 minutes
    path: '/',
    sameSite: 'lax',
    secure: callbackUrl.protocol === 'https:',
  });
  cookieStore.set('oauth_next', nextPath, {
    httpOnly: true,
    maxAge: 600,
    path: '/',
    sameSite: 'lax',
    secure: callbackUrl.protocol === 'https:',
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl.href,
    response_type: 'code',
    scope: 'openid email profile',
    state,
  });

  const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;

  return NextResponse.redirect(googleAuthUrl);
}
