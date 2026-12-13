import { NextResponse } from 'next/server';
import { getGoogleClientId, googleCallbackUrl } from '../google-config';

/** Public diagnostics report a client ID prefix and the exact callback URI. */
export async function GET() {
  try {
    const clientId = await getGoogleClientId();
    if (clientId) {
      return NextResponse.json({
        configured: true,
        clientIdPrefix: clientId.slice(0, 12),
        redirectUri: googleCallbackUrl().href,
      });
    }
  } catch {
    // An unreachable API also means the sign-in flow is unavailable.
  }
  return NextResponse.json(
    { configured: false, clientIdPrefix: null, redirectUri: null },
    { status: 503 }
  );
}
