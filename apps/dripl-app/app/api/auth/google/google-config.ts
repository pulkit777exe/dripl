import { normalizeOrigin } from '@dripl/utils/origin';
import { apiBaseUrl } from '@/lib/server/api-base-url';

export function googleCallbackUrl(): URL {
  const appOrigin = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) ?? 'http://localhost:3000';
  return new URL('/api/auth/google/callback', appOrigin);
}

export async function getGoogleClientId(): Promise<string | null> {
  // Fetch the public ID from the service that exchanges and verifies the token.
  const response = await fetch(`${apiBaseUrl()}/auth/google-config`, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8_000),
  });
  if (response.status === 503) {
    const body = await response.json().catch(() => null);
    if (body?.error === 'GOOGLE_NOT_CONFIGURED') return null;
  }
  if (!response.ok) throw new Error(`OAuth configuration request returned ${response.status}`);

  const { clientId } = await response.json();
  if (typeof clientId !== 'string' || !clientId)
    throw new Error('Google client ID missing from API response');
  return clientId;
}
