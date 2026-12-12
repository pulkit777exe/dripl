import { bffClientHeaders } from '@/lib/server/bff-client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readRequestBody, RequestBodyTooLargeError } from '@/lib/server/requestBody';
import { hasAllowedOrigin } from '@/lib/server/origin';
import { apiBaseUrl } from '@/lib/server/api-base-url';

const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const RoomPayload = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  content: z.unknown().optional(),
});

function forwardedCookie(request: NextRequest, csrfToken?: string): string {
  const existing = request.headers.get('cookie') ?? '';
  if (!csrfToken) return existing;
  const withoutOld = existing
    .split(';')
    .filter(part => !part.trim().startsWith('csrf-token='))
    .join(';');
  return `${withoutOld}${withoutOld ? '; ' : ''}csrf-token=${encodeURIComponent(csrfToken)}`;
}

export async function POST(request: NextRequest) {
  if (!hasAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_CONTENT_BYTES + 16_384) {
    return NextResponse.json({ error: 'Canvas content too large.' }, { status: 413 });
  }

  let body: unknown;
  try {
    const raw = await readRequestBody(request, MAX_CONTENT_BYTES);
    body = JSON.parse(raw);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: 'Canvas content too large.' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Invalid canvas payload.' }, { status: 400 });
  }

  const parsed = RoomPayload.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid canvas payload.' }, { status: 400 });
  }
  const { name, content } = parsed.data;

  const cookie = request.headers.get('cookie') ?? '';
  const authorization = request.headers.get('authorization');
  const baseUrl = apiBaseUrl();

  const clientHeaders = bffClientHeaders(request.headers);
  try {
    const csrfResponse = await fetch(`${baseUrl.replace(/\/api$/, '')}/csrf-token`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        ...clientHeaders,
        ...(cookie ? { cookie } : {}),
        ...(authorization ? { authorization } : {}),
      },
      cache: 'no-store',
    });
    if (!csrfResponse.ok) {
      return NextResponse.json({ error: 'Unable to initialize security token' }, { status: 503 });
    }
    const csrfPayload = (await csrfResponse.json()) as { token?: string };
    if (!csrfPayload.token) {
      return NextResponse.json({ error: 'Unable to initialize security token' }, { status: 503 });
    }

    const response = await fetch(`${baseUrl}/rooms`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...clientHeaders,
        'content-type': 'application/json',
        'x-csrf-token': csrfPayload.token,
        cookie: forwardedCookie(request, csrfPayload.token),
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify({ name, content: typeof content === 'string' ? content : '[]' }),
      cache: 'no-store',
    });
    if (response.status === 401) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!response.ok) {
      return NextResponse.json({ error: 'Unable to create room.' }, { status: response.status });
    }
    const payload = (await response.json()) as {
      room?: { slug?: string };
      data?: { room?: { slug?: string } };
    };
    // `POST /rooms` answers through `defineRoute`, so the room lives inside
    // the uniform `{ data }` envelope; the raw shape is still accepted so an
    // older http-server keeps working against this proxy.
    const room = payload.room ?? payload.data?.room;
    if (!room?.slug) {
      return NextResponse.json({ error: 'Invalid room response.' }, { status: 500 });
    }
    return NextResponse.json({ roomId: room.slug });
  } catch {
    return NextResponse.json({ error: 'Unable to create room.' }, { status: 500 });
  }
}
