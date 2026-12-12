import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as login } from '@/app/api/auth/login/route';
import { POST as logout } from '@/app/api/auth/logout/route';

const APP_ORIGIN = 'http://localhost:3000';
const API_URL = 'http://api.test:3002/api';

function appRequest(
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(`${APP_ORIGIN}${path}`, {
    method: 'POST',
    headers: { origin: APP_ORIGIN, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function sessionCookies(response: Response): string[] {
  return response.headers.getSetCookie().filter(cookie => cookie.startsWith('dripl-session='));
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_ORIGIN);
  vi.stubEnv('HTTP_SERVER_URL', API_URL.replace(/\/api$/, ''));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('secure auth BFF session cookies', () => {
  it('exchanges credentials without returning or accepting session JWT in JSON; sets a first-party HttpOnly cookie', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).endsWith('/csrf-token')) return Response.json({ token: 'csrf-secret' });
        if (String(url).endsWith('/api/auth/login')) {
          const response = Response.json({
            user: { id: 'u1', email: 'a@example.com', name: null, image: null },
          });
          response.headers.append(
            'set-cookie',
            'dripl-session=session-jwt; Path=/; HttpOnly; SameSite=None; Secure'
          );
          return response;
        }
        throw new Error(`unexpected fetch ${url}`);
      })
    );

    const response = await login(
      appRequest(
        '/api/auth/login',
        { email: 'a@example.com', password: 'password' },
        { cookie: 'unrelated=value', authorization: 'Bearer incoming' }
      )
    );

    expect(response.status).toBe(200);
    const payload = (await response.json()) as Record<string, unknown>;
    expect(payload).not.toHaveProperty('sessionToken');
    expect(JSON.stringify(payload)).not.toContain('session-jwt');
    expect(payload).toEqual({
      user: { id: 'u1', email: 'a@example.com', name: null, image: null },
    });

    const apiLogin = calls.find(call => call.url.endsWith('/api/auth/login'))!;
    expect(apiLogin.init?.body).not.toContain('sessionToken');
    const apiHeaders = new Headers(apiLogin.init?.headers);
    expect(apiHeaders.get('x-csrf-token')).toBe('csrf-secret');
    expect(apiHeaders.get('cookie')).toBe('csrf-token=csrf-secret');
    expect(apiHeaders.has('authorization')).toBe(false);
    const csrfHeaders = new Headers(calls[0]?.init?.headers);
    expect(csrfHeaders.has('authorization')).toBe(false);
    expect(csrfHeaders.has('cookie')).toBe(false);

    const cookies = sessionCookies(response);
    expect(cookies).toHaveLength(1);
    expect(cookies.every(cookie => cookie.includes('HttpOnly'))).toBe(true);
    expect(cookies.every(cookie => cookie.includes('session-jwt'))).toBe(true);
    expect(cookies.some(cookie => cookie.includes('SameSite=lax'))).toBe(true);
  });

  it('rejects cross-origin login before any server-to-server credential check', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const request = appRequest(
      '/api/auth/login',
      { email: 'a@example.com', password: 'password' },
      { origin: 'https://attacker.example' }
    );
    const response = await login(request);
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('revokes session and emits clearing HttpOnly cookies on logout', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        const response = Response.json({ ok: true });
        response.headers.append(
          'set-cookie',
          'dripl-session=; Path=/; Expires=Thu, 01 Jan 1970; HttpOnly'
        );
        return response;
      })
    );

    const response = await logout(
      appRequest('/api/auth/logout', undefined, {
        cookie: 'dripl-session=session-jwt; unrelated=value',
      })
    );

    expect(response.status).toBe(200);
    const apiLogout = calls.find(call => call.url.endsWith('/api/auth/logout'))!;
    expect(apiLogout).toBeDefined();
    const headers = new Headers(apiLogout.init?.headers);
    expect(headers.get('authorization')).toBe('Bearer session-jwt');
    expect(headers.get('x-csrf-token')).toBeTruthy();
    expect(headers.get('cookie')).toBe(`csrf-token=${headers.get('x-csrf-token')}`);

    const cookies = sessionCookies(response);
    expect(cookies).toHaveLength(1);
    expect(cookies.every(cookie => cookie.includes('HttpOnly'))).toBe(true);
    expect(cookies.some(cookie => cookie.includes('Max-Age=0'))).toBe(true); // app clear
    expect(cookies.some(cookie => cookie.includes('dripl-session=;'))).toBe(true); // API clear
  });
});
