import { NextRequest } from 'next/server';
import { BFF_CLIENT_HEADER, verifyBffClient } from '@dripl/utils/bff-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH, POST } from '@/app/api/backend/[...path]/route';

const app = 'https://canvas.example.test';
const upstream = 'https://api.example.net/proxy';
const token = 'a'.repeat(64);

function request(path: string[], init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  return new NextRequest(`${app}/api/backend/${path.join('/')}`, init);
}

function params(...path: string[]) {
  return { params: Promise.resolve({ path }) };
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', app);
  vi.stubEnv('HTTP_SERVER_URL', upstream);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('first-party browser API', () => {
  it('sends the app session to the configured API and keeps personal responses uncached', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ user: { id: 'owner' } }));
    const response = await GET(
      request(['auth', 'me'], { headers: { cookie: 'dripl-session=session; unrelated=secret' } }),
      params('auth', 'me')
    );

    expect(fetchMock).toHaveBeenCalledWith(
      `${upstream}/api/auth/me`,
      expect.objectContaining({ cache: 'no-store', redirect: 'manual' })
    );
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('cookie')).toBe(
      'dripl-session=session'
    );
    expect(await response.json()).toEqual({ user: { id: 'owner' } });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('issues the upstream CSRF token as an app-host cookie for the next mutation', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ token }));
    const response = await GET(request(['csrf-token']), params('csrf-token'));
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${upstream}/csrf-token`);
    expect(response.headers.get('set-cookie')).toMatch(/csrf-token=.*Secure.*HttpOnly/i);
    expect(await response.json()).toEqual({ token });

    fetchMock.mockResolvedValueOnce(Response.json({ data: { id: 'board' } }));
    const saved = await PATCH(
      request(['files', 'board'], {
        method: 'PATCH',
        headers: {
          origin: app,
          cookie: `dripl-session=session; csrf-token=${token}`,
          'content-type': 'application/json',
          'x-csrf-token': token,
        },
        body: JSON.stringify({ name: 'Board' }),
      }),
      params('files', 'board')
    );
    const outgoing = fetchMock.mock.calls[1]?.[1];
    expect(new Headers(outgoing?.headers).get('x-csrf-token')).toBe(token);
    expect(new Headers(outgoing?.headers).get('cookie')).toBe(
      `dripl-session=session; csrf-token=${token}`
    );
    expect(await new Response(outgoing?.body).json()).toEqual({ name: 'Board' });
    expect(await saved.json()).toEqual({ data: { id: 'board' } });
  });

  it('signs the visitor IP only from the configured trusted ingress', async () => {
    const secret = 'test-only-bff-secret';
    vi.stubEnv('BFF_CLIENT_SECRET', secret);
    vi.stubEnv('TRUST_PROXY', 'false');
    vi.stubEnv('VERCEL', '0');
    const incoming = {
      headers: {
        'x-forwarded-for': '203.0.113.1, 203.0.113.2',
        'x-vercel-forwarded-for': '203.0.113.3',
        [BFF_CLIENT_HEADER]: 'spoofed',
      },
    };
    const getClientIp = async () => {
      fetchMock.mockResolvedValueOnce(Response.json({}));
      await GET(request(['auth', 'me'], incoming), params('auth', 'me'));
      const header = new Headers(fetchMock.mock.lastCall?.[1]?.headers).get(BFF_CLIENT_HEADER);
      expect(header).not.toBe('spoofed');
      return verifyBffClient(header ?? undefined, secret);
    };

    // No trusted ingress: sign a stable BFF sentinel (proves BFF identity, not client IP).
    expect(await getClientIp()).toBe('bff');
    vi.stubEnv('TRUST_PROXY', 'true');
    expect(await getClientIp()).toBe('203.0.113.2');
    vi.stubEnv('VERCEL', '1');
    expect(await getClientIp()).toBe('203.0.113.3');
  });

  it('refuses foreign writes and paths outside the browser contract before forwarding', async () => {
    const foreign = await POST(
      request(['files'], { method: 'POST', headers: { origin: 'https://other.example' } }),
      params('files')
    );
    const internal = await GET(request(['internal']), params('internal'));
    const separator = await GET(request(['files', 'file']), params('files', '../internal'));
    expect([foreign.status, internal.status, separator.status]).toEqual([403, 404, 404]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards image authorization metadata and keeps raw uploads off the app server', async () => {
    const headers = {
      origin: app,
      cookie: `dripl-session=session; csrf-token=${token}`,
      'content-type': 'application/json',
      'x-csrf-token': token,
    };
    const body = { size: 6 * 1024 * 1024, contentType: 'image/png' };
    fetchMock.mockResolvedValueOnce(Response.json({ grant: 'scoped-grant' }));
    const response = await POST(
      request(['images', 'upload-grant'], { method: 'POST', headers, body: JSON.stringify(body) }),
      params('images', 'upload-grant')
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ grant: 'scoped-grant' });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${upstream}/api/images/upload-grant`);
    expect(await new Response(fetchMock.mock.calls[0]?.[1]?.body).json()).toEqual(body);
    for (const path of [['images'], ['images', 'upload']]) {
      const refused = await POST(request(path, { method: 'POST', headers }), params(...path));
      expect(refused.status).toBe(404);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects redirects and preserves API status and retry guidance', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.redirect('https://elsewhere.test/'))
      .mockResolvedValueOnce(
        Response.json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'Retry-After': '60' } })
      );
    const first = await GET(request(['auth', 'me']), params('auth', 'me'));
    const second = await GET(request(['files']), params('files'));
    expect(first.status).toBe(502);
    expect(second.status).toBe(429);
    expect(second.headers.get('retry-after')).toBe('60');
  });
});
