import { NextResponse } from 'next/server';
import { getGoogleClientId, googleCallbackUrl } from '../google-config';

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
    /* fall back below */
  }
  return NextResponse.json(
    { configured: false, clientIdPrefix: null, redirectUri: null },
    { status: 503 }
  );
}
