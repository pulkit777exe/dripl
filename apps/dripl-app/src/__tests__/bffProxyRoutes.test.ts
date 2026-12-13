import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const APP_ORIGIN = 'http://localhost:3000';
const API_ORIGIN = 'http://api.test:3002';

const fetchMock = vi.fn();

function upstream(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function calledUrls(): string[] {
  return fetchMock.mock.calls.map(call => String(call[0]));
}

function bodyFor(url: string): unknown {
  const call = fetchMock.mock.calls.find(entry => String(entry[0]).includes(url));
  if (!call) throw new Error(`no fetch call matched ${url}; saw ${calledUrls().join(', ')}`);
  return JSON.parse(String(call[1]?.body ?? 'null'));
}

function headersFor(url: string): Headers {
  const call = fetchMock.mock.calls.find(entry => String(entry[0]).includes(url));
  if (!call) throw new Error(`no fetch call matched ${url}; saw ${calledUrls().join(', ')}`);
  return new Headers(call[1]?.headers as HeadersInit);
}

function forwardedCsrfCookies(cookieHeader: string): string[] {
  return cookieHeader
    .split(';')
    .map(part => part.trim())
    .filter(part => part.startsWith('csrf-token='))
    .map(part => part.slice('csrf-token='.length));
}

function shareRequest(options?: {
  origin?: string | null;
  cookie?: string;
  body?: string;
  headers?: Record<string, string>;
}) {
  const headers: Record<string, string> = { ...options?.headers };
  const origin = options?.origin === undefined ? APP_ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  if (options?.cookie) headers.cookie = options.cookie;
  return new NextRequest('http://localhost:3000/api/share', {
    method: 'POST',
    body: options?.body ?? JSON.stringify({ fileId: 'file-1', permission: 'view' }),
    headers,
  });
}

function roomsRequest(options?: {
  origin?: string | null;
  body?: string;
  headers?: Record<string, string>;
}) {
  const headers: Record<string, string> = { ...options?.headers };
  const origin = options?.origin === undefined ? APP_ORIGIN : options.origin;
  if (origin !== null) headers.origin = origin;
  return new NextRequest('http://localhost:3000/api/canvas/rooms', {
    method: 'POST',
    body: options?.body ?? JSON.stringify({ content: '[]' }),
    headers,
  });
}

describe('BFF proxy routes: /api/share and /api/canvas/rooms', () => {
  let shareRoute: typeof import('@/app/api/share/route');
  let roomsRoute: typeof import('@/app/api/canvas/rooms/route');
  let shareByTokenRoute: typeof import('@/app/api/share/[token]/route');

  beforeEach(async () => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.resetModules();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('API_SERVER_URL', API_ORIGIN);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_ORIGIN);
    vi.stubEnv('NODE_ENV', 'production');

    fetchMock.mockImplementation(async (url: string) => {
      const target = String(url);
      if (target.endsWith('/csrf-token')) return upstream({ token: 'issued-csrf' });
      if (target.endsWith('/api/rooms')) return upstream({ room: { slug: 'room-7' } });
      if (target.endsWith('/share')) return upstream({ token: 'share-token-1' });
      if (target.includes('/api/share/')) return upstream({ token: 'share-token-1' });
      return upstream({ error: `unexpected upstream call: ${target}` }, 500);
    });

    shareRoute = await import('@/app/api/share/route');
    roomsRoute = await import('@/app/api/canvas/rooms/route');
    shareByTokenRoute = await import('@/app/api/share/[token]/route');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('refuses a production share POST with no Origin and never reaches http-server', async () => {
    const response = await shareRoute.POST(shareRequest({ origin: null }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden origin' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a production share POST from a foreign origin', async () => {
    const response = await shareRoute.POST(
      shareRequest({ origin: 'https://attacker.example', cookie: 'dripl-session=t' })
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a production share POST when no app origin is configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', undefined);
    vi.stubEnv('APP_URL', undefined);

    const response = await shareRoute.POST(shareRequest({ origin: APP_ORIGIN }));

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('admits a production share POST from the configured origin', async () => {
    const response = await shareRoute.POST(
      shareRequest({ origin: APP_ORIGIN, cookie: 'dripl-session=t' })
    );

    expect(response.status).toBe(200);
    expect(calledUrls()).toContain(`${API_ORIGIN}/csrf-token`);
  });

  async function sharePostAsNodeEnv(nodeEnv: string, origin: string | null) {
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.resetModules();
    vi.stubGlobal('fetch', fetchMock);
    const route = await import('@/app/api/share/route');
    return route.POST(shareRequest({ origin }));
  }

  it('admits a share POST with no Origin outside production', async () => {
    const response = await sharePostAsNodeEnv('development', null);
    expect(response.status).toBe(200);
  });

  it('still refuses a foreign Origin outside production', async () => {
    const response = await sharePostAsNodeEnv('development', 'https://attacker.example');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden origin' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('admits a same-origin POST outside production', async () => {
    const response = await sharePostAsNodeEnv('development', APP_ORIGIN);
    expect(response.status).toBe(200);
  });

  it('refuses a share POST whose declared content-length exceeds the 10 kB cap', async () => {
    const response = await shareRoute.POST(
      shareRequest({ headers: { 'content-length': '10001' }, body: '{"fileId":"f"}' })
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Payload too large' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a share POST whose streamed body exceeds the cap with no declared length', async () => {
    const response = await shareRoute.POST(
      shareRequest({ body: JSON.stringify({ fileId: 'f'.repeat(11_000), permission: 'view' }) })
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Payload too large' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a share POST whose body is not JSON', async () => {
    const response = await shareRoute.POST(shareRequest({ body: 'not json at all' }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid request payload' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing permission', { fileId: 'file-1' }],
    ['an unknown permission', { fileId: 'file-1', permission: 'admin' }],
    ['a blank fileId', { fileId: '   ', permission: 'view' }],
    ['an over-long fileId', { fileId: 'f'.repeat(101), permission: 'view' }],
    ['an expiry beyond one year', { fileId: 'file-1', permission: 'view', expiresInHours: 8761 }],
    ['a non-positive expiry', { fileId: 'file-1', permission: 'view', expiresInHours: 0 }],
    ['a fractional expiry', { fileId: 'file-1', permission: 'view', expiresInHours: 1.5 }],
  ])('refuses %s before contacting the share service', async (_label, payload) => {
    const response = await shareRoute.POST(shareRequest({ body: JSON.stringify(payload) }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'fileId and permission are required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 503 and skips the share call when the CSRF bootstrap itself fails', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token') ? upstream({ error: 'down' }, 502) : upstream({})
    );

    const response = await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Unable to initialize security token' });
    expect(calledUrls()).toEqual([`${API_ORIGIN}/csrf-token`]);
  });

  it('answers 503 when the CSRF bootstrap returns a body with no token', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token') ? upstream({ token: '' }) : upstream({})
    );

    const response = await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Unable to initialize security token' });
    expect(calledUrls()).toEqual([`${API_ORIGIN}/csrf-token`]);
  });

  it('answers 503 when the share service is unreachable', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/csrf-token')) return upstream({ token: 'issued-csrf' });
      throw new TypeError('fetch failed');
    });

    const response = await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Share service unavailable' });
  });

  it('forwards only permission and expiresInHours, never the caller-supplied id or extra fields', async () => {
    await shareRoute.POST(
      shareRequest({
        cookie: 'dripl-session=t',
        body: JSON.stringify({
          fileId: 'file-1',
          permission: 'edit',
          expiresInHours: 24,
          content: '[]',
          name: 'renamed by caller',
          userId: 'attacker-controlled-id',
        }),
      })
    );

    expect(bodyFor('/share')).toEqual({ permission: 'edit', expiresInHours: 24 });
  });

  it('omits expiresInHours entirely when the caller did not send one', async () => {
    await shareRoute.POST(
      shareRequest({
        cookie: 'dripl-session=t',
        body: JSON.stringify({ fileId: 'file-1', permission: 'view', expiresInHours: undefined }),
      })
    );

    expect(bodyFor('/share')).toEqual({ permission: 'view' });
    expect(Object.keys(bodyFor('/share') as object)).not.toContain('expiresInHours');
  });

  it('percent-encodes the fileId so it cannot escape the share path segment', async () => {
    await shareRoute.POST(
      shareRequest({
        cookie: 'dripl-session=t',
        body: JSON.stringify({ fileId: '../../admin/other-user-file', permission: 'view' }),
      })
    );

    const [shareUrl] = calledUrls().filter(url => url.includes('/files/'));
    expect(shareUrl).toBe(`${API_ORIGIN}/api/files/..%2F..%2Fadmin%2Fother-user-file/share`);
  });

  it('replaces a client-supplied csrf-token cookie with the issued one', async () => {
    await shareRoute.POST(
      shareRequest({
        cookie: 'dripl-session=t; csrf-token=attacker-chosen; other=keep-me',
      })
    );

    const forwarded = headersFor('/files/');
    expect(forwardedCsrfCookies(forwarded.get('cookie') ?? '')).toEqual(['issued-csrf']);
    expect(forwarded.get('x-csrf-token')).toBe('issued-csrf');
    expect(forwarded.get('cookie')).toContain('other=keep-me');
  });

  it('passes a downstream refusal status through instead of flattening it', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token')
        ? upstream({ token: 'issued-csrf' })
        : upstream({ error: 'Forbidden origin' }, 403)
    );

    const response = await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden origin' });
  });

  it('keeps the upstream status when the share service answers with a non-JSON body', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/csrf-token')) return upstream({ token: 'issued-csrf' });
      return new Response('<html>502 Bad Gateway</html>', { status: 502 });
    });

    const response = await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({});
  });

  it('uses HTTP_SERVER_URL as the canonical base and accepts the legacy alias', async () => {
    vi.stubEnv('API_SERVER_URL', undefined);
    vi.stubEnv('HTTP_SERVER_URL', 'http://from-http-server.test:3002/');
    await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));
    expect(calledUrls()).toContain('http://from-http-server.test:3002/csrf-token');

    fetchMock.mockClear();
    vi.stubEnv('HTTP_SERVER_URL', undefined);
    vi.stubEnv('API_SERVER_URL', 'http://from-api-server.test:3002/api');
    await shareRoute.POST(shareRequest({ cookie: 'dripl-session=t' }));
    expect(calledUrls()).toContain('http://from-api-server.test:3002/csrf-token');
    expect(calledUrls().some(url => url.includes('/api/api'))).toBe(false);
  });

  it('omits the cookie and authorization headers entirely when the caller sent neither', async () => {
    await shareRoute.POST(shareRequest());

    const csrfHeaders = headersFor('/csrf-token');
    const shareHeaders = headersFor('/files/');
    expect(csrfHeaders.get('cookie')).toBeNull();
    expect(csrfHeaders.get('authorization')).toBeNull();
    expect(shareHeaders.get('authorization')).toBeNull();
    expect(shareHeaders.get('cookie')).toBe('csrf-token=issued-csrf');
  });

  it('refuses a rooms POST with no Origin at all', async () => {
    const response = await roomsRoute.POST(roomsRequest({ origin: null }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Forbidden origin' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a rooms POST from a foreign origin', async () => {
    const response = await roomsRoute.POST(roomsRequest({ origin: 'https://attacker.example' }));

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a rooms POST whose declared content-length exceeds the canvas cap', async () => {
    const response = await roomsRoute.POST(
      roomsRequest({ headers: { 'content-length': String(2 * 1024 * 1024 + 16_384 + 1) } })
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Canvas content too large.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a rooms POST whose streamed body exceeds the cap with no declared length', async () => {
    const response = await roomsRoute.POST(
      roomsRequest({ body: JSON.stringify({ content: '['.repeat(2 * 1024 * 1024 + 1) }) })
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Canvas content too large.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a rooms POST whose body is not JSON', async () => {
    const response = await roomsRoute.POST(roomsRequest({ body: 'not json at all' }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid canvas payload.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', JSON.stringify({})],
    ['numeric', JSON.stringify({ content: 42 })],
    ['an object', JSON.stringify({ content: { elements: [] } })],
    ['null', JSON.stringify({ content: null })],
  ])('substitutes an empty scene for %s content', async (_label, body) => {
    const response = await roomsRoute.POST(roomsRequest({ body }));

    expect(response.status).toBe(200);
    expect(bodyFor('/rooms')).toEqual({ content: '[]' });
  });

  it.each(['', 31, 'x'.repeat(201)])(
    'rejects an invalid explicit room name before contacting the API',
    async name => {
      const response = await roomsRoute.POST(roomsRequest({ body: JSON.stringify({ name }) }));
      expect(response.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('creates a named private room using the Express token endpoint behind a base path', async () => {
    vi.stubEnv('HTTP_SERVER_URL', `${API_ORIGIN}/dripl-proxy/api/`);
    const response = await roomsRoute.POST(
      roomsRequest({
        body: JSON.stringify({ name: '  Sprint review  ', isPublic: true }),
        headers: { cookie: 'dripl-session=verified-session; csrf-token=stale' },
      })
    );

    expect(response.status).toBe(200);
    expect(calledUrls()).toEqual([
      `${API_ORIGIN}/dripl-proxy/csrf-token`,
      `${API_ORIGIN}/dripl-proxy/api/rooms`,
    ]);
    expect(bodyFor('/rooms')).toEqual({ name: 'Sprint review', content: '[]' });
    expect(headersFor('/csrf-token').get('cookie')).toContain('dripl-session=verified-session');
    const forwarded = headersFor('/rooms');
    expect(forwarded.get('x-csrf-token')).toBe('issued-csrf');
    expect(forwarded.get('cookie')).toContain('dripl-session=verified-session');
    expect(forwardedCsrfCookies(forwarded.get('cookie') ?? '')).toEqual(['issued-csrf']);
  });

  it('maps a downstream 401 to 401, distinct from the 503 CSRF failure', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token')
        ? upstream({ token: 'issued-csrf' })
        : upstream({ error: 'Unauthorized' }, 401)
    );

    const response = await roomsRoute.POST(roomsRequest());

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized' });
  });

  it('preserves a downstream non-ok status other than 401', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token')
        ? upstream({ token: 'issued-csrf' })
        : upstream({ error: 'slow down' }, 429)
    );

    const response = await roomsRoute.POST(roomsRequest());

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: 'Unable to create room.' });
  });

  it('answers 500 when the room service reports success without a slug', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/csrf-token')
        ? upstream({ token: 'issued-csrf' })
        : upstream({ room: {} })
    );

    const response = await roomsRoute.POST(roomsRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Invalid room response.' });
  });

  it('answers 500 when the room service is unreachable', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/csrf-token')) return upstream({ token: 'issued-csrf' });
      throw new TypeError('fetch failed');
    });

    const response = await roomsRoute.POST(roomsRequest());

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'Unable to create room.' });
  });

  it('answers 503 for both CSRF bootstrap failure shapes', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/csrf-token') ? upstream({ error: 'down' }, 502) : upstream({})
    );
    const bootstrapFailed = await roomsRoute.POST(roomsRequest());

    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith('/csrf-token') ? upstream({ token: '' }) : upstream({})
    );
    const tokenMissing = await roomsRoute.POST(roomsRequest());

    expect(bootstrapFailed.status).toBe(503);
    expect(tokenMissing.status).toBe(503);
    expect(await bootstrapFailed.json()).toEqual({ error: 'Unable to initialize security token' });
    expect(await tokenMissing.json()).toEqual({ error: 'Unable to initialize security token' });
    expect(calledUrls()).toEqual([`${API_ORIGIN}/csrf-token`]);
  });

  it('returns the room slug as roomId and forwards the session cookie', async () => {
    const response = await roomsRoute.POST(
      roomsRequest({ body: JSON.stringify({ content: '[{"id":"e1"}]' }) })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ roomId: 'room-7' });
    expect(bodyFor('/rooms')).toEqual({ content: '[{"id":"e1"}]' });
    expect(headersFor('/rooms').get('cookie')).toContain('csrf-token=issued-csrf');
    expect(calledUrls()).toEqual([`${API_ORIGIN}/csrf-token`, `${API_ORIGIN}/api/rooms`]);
  });

  it('reads the room out of the uniform { data } envelope', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/csrf-token')) return upstream({ token: 'issued-csrf' });
      return upstream({ data: { status: 'room created', room: { slug: 'room-9' } } }, 201);
    });

    const response = await roomsRoute.POST(roomsRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ roomId: 'room-9' });
  });

  it('serves a share read with no-store and the upstream payload', async () => {
    const response = await shareByTokenRoute.GET(
      new Request('http://localhost:3000/api/share/t1'),
      {
        params: Promise.resolve({ token: 't1' }),
      }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ token: 'share-token-1' });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('keeps a 404 for an unknown share token rather than inventing one', async () => {
    fetchMock.mockImplementation(async () => upstream({ error: 'Not found' }, 404));

    const response = await shareByTokenRoute.GET(
      new Request('http://localhost:3000/api/share/t1'),
      {
        params: Promise.resolve({ token: 't1' }),
      }
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Not found' });
  });

  it('answers 503 when the share service is unreachable on the read path', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('fetch failed');
    });

    const response = await shareByTokenRoute.GET(
      new Request('http://localhost:3000/api/share/t1'),
      {
        params: Promise.resolve({ token: 't1' }),
      }
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Share service unavailable' });
  });
});
