import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const APP_ORIGIN = 'http://localhost:3000';
const API_ORIGIN = 'http://api.test:3002';
const GOOGLE_AUTH_HOST = 'accounts.google.com';

const CLIENT_ID = 'client-id-abc.apps.googleusercontent.com';
const CLIENT_SECRET = 'GOCSPX-super-secret-value';

interface RecordedCookie {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

const { cookieJar, cookieCalls } = vi.hoisted(() => {
  const jar = new Map<string, string>();
  const calls: { set: RecordedCookie[]; delete: string[] } = { set: [], delete: [] };
  return { cookieJar: jar, cookieCalls: calls };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      cookieCalls.set.push({ name, value, options });
      cookieJar.set(name, value);
    },
    delete: (name: string) => {
      cookieCalls.delete.push(name);
      cookieJar.delete(name);
    },
  }),
}));

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function setCookie(response: Response, name: string): string | undefined {
  const all = response.headers.getSetCookie();
  return all.find(value => value.startsWith(`${name}=`));
}

function startRequest(search = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/auth/google${search}`);
}

function callbackRequest(search: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/auth/google/callback${search}`);
}

function goodCallbackRequest(state = 'the-expected-state'): NextRequest {
  cookieJar.set('oauth_state', state);
  return callbackRequest(`?code=auth-code-abc&state=${state}`);
}

describe('Google OAuth routes', () => {
  let startRoute: typeof import('@/app/api/auth/google/route');
  let callbackRoute: typeof import('@/app/api/auth/google/callback/route');

  beforeEach(async () => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.resetModules();
    cookieJar.clear();
    cookieCalls.set.length = 0;
    cookieCalls.delete.length = 0;
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_ORIGIN);
    vi.stubEnv('HTTP_SERVER_URL', API_ORIGIN);
    vi.stubEnv('GOOGLE_CLIENT_ID', 'stale-frontend-client');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', undefined);

    fetchMock.mockImplementation(async (url: string) => {
      if (String(url) === `${API_ORIGIN}/api/auth/google-config`)
        return jsonResponse({ clientId: CLIENT_ID });
      if (String(url) === `${API_ORIGIN}/api/auth/google`) {
        const response = jsonResponse({ user: { id: 'u', email: 'e', name: null, image: null } });
        response.headers.append(
          'set-cookie',
          'dripl-session=dripl-session-token; Path=/; HttpOnly; SameSite=Lax'
        );
        return response;
      }
      return jsonResponse({ error: `unexpected upstream call: ${String(url)}` }, 500);
    });

    startRoute = await import('@/app/api/auth/google/route');
    callbackRoute = await import('@/app/api/auth/google/callback/route');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('redirects to Google with the configured client and binds state to an httpOnly cookie', async () => {
    const response = await startRoute.GET(startRequest());

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.host).toBe(GOOGLE_AUTH_HOST);
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(
      `${APP_ORIGIN}/api/auth/google/callback`
    );
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe('openid email profile');
    expect(location.searchParams.has('prompt')).toBe(false);
    expect(location.searchParams.has('access_type')).toBe(false);

    const state = location.searchParams.get('state');
    expect(state).toMatch(/^[0-9a-f-]{36}$/i);
    expect(cookieJar.get('oauth_state')).toBe(state);
  });

  it('normalizes the app URL before building the redirect URI', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://dripl.example/');
    const slashed = await startRoute.GET(startRequest());
    expect(new URL(slashed.headers.get('location') ?? '').searchParams.get('redirect_uri')).toBe(
      'https://dripl.example/api/auth/google/callback'
    );

    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'not a url');
    const garbage = await startRoute.GET(startRequest());
    expect(new URL(garbage.headers.get('location') ?? '').searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/api/auth/google/callback'
    );
  });

  it('mints a fresh state on every request so a captured one cannot be replayed', async () => {
    await startRoute.GET(startRequest());
    const first = cookieJar.get('oauth_state');
    await startRoute.GET(startRequest());
    const second = cookieJar.get('oauth_state');

    expect(second).not.toBe(first);
  });

  it('refuses to start a sign-in when Google OAuth is not configured', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'GOOGLE_NOT_CONFIGURED' }, 503));

    const response = await startRoute.GET(startRequest());

    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/login');
    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'oauth_not_configured'
    );
    expect(cookieCalls.set).toEqual([]);
  });

  it.each([
    ['a same-origin path', '/board/abc', '/board/abc'],
    ['an off-site absolute URL', 'https://attacker.example/steal', '/dashboard'],
    ['a protocol-relative URL', '//attacker.example/steal', '/dashboard'],
    ['a backslash URL', '/\\attacker.example/steal', '/dashboard'],
    ['no next at all', undefined, '/dashboard'],
  ])('turns %s into the oauth_next cookie', async (_label, next, expected) => {
    const search = next === undefined ? '' : `?next=${encodeURIComponent(next)}`;
    const response = await startRoute.GET(startRequest(search));

    expect(cookieJar.get('oauth_next')).toBe(expected);
    expect(response.status).toBe(307);
  });

  it('marks the oauth state cookies secure only for an https frontend url', async () => {
    await startRoute.GET(startRequest());
    const insecure = cookieCalls.set.slice();

    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://dripl.example');
    await startRoute.GET(startRequest());
    const secure = cookieCalls.set.slice(insecure.length);

    expect(insecure.map(entry => entry.name)).toEqual(['oauth_state', 'oauth_next']);
    expect(secure.map(entry => entry.name)).toEqual(['oauth_state', 'oauth_next']);
    for (const entry of insecure) expect(entry.options?.secure).toBe(false);
    for (const entry of secure) expect(entry.options?.secure).toBe(true);
  });

  it('refuses a callback with no state and never contacts Google', async () => {
    const response = await callbackRoute.GET(callbackRequest('?code=auth-code-abc'));

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'invalid_state'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a callback whose state does not match the cookie', async () => {
    cookieJar.set('oauth_state', 'the-real-state');

    const response = await callbackRoute.GET(callbackRequest('?code=auth-code-abc&state=guessed'));

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'invalid_state'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a provider-side error as google_* even without a valid state', async () => {
    const response = await callbackRoute.GET(callbackRequest('?error=access_denied'));

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.searchParams.get('error')).toBe('google_access_denied');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a valid state with no authorization code and never contacts Google', async () => {
    cookieJar.set('oauth_state', 'the-expected-state');
    const response = await callbackRoute.GET(callbackRequest('?state=the-expected-state'));

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'missing_code'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports missing API configuration without issuing a session', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'GOOGLE_NOT_CONFIGURED' }, 503));

    const response = await callbackRoute.GET(goodCallbackRequest());

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'oauth_not_configured'
    );
    expect(setCookie(response, 'dripl-session')).toBeUndefined();
  });

  it('clears the single-use state cookies on every outcome', async () => {
    await callbackRoute.GET(callbackRequest('?code=abc'));
    expect(cookieCalls.delete).toEqual(expect.arrayContaining(['oauth_state', 'oauth_next']));
    expect(cookieJar.has('oauth_state')).toBe(false);

    cookieCalls.delete.length = 0;
    await callbackRoute.GET(goodCallbackRequest());
    expect(cookieCalls.delete).toEqual(expect.arrayContaining(['oauth_state', 'oauth_next']));
    expect(cookieJar.has('oauth_state')).toBe(false);
  });

  it('never puts the code, the client secret or the id token in the redirect on a failed exchange', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'GOOGLE_TOKEN_EXCHANGE_FAILED' }, 401));

    const response = await callbackRoute.GET(goodCallbackRequest());

    const location = response.headers.get('location') ?? '';
    expect(new URL(location).searchParams.get('error')).toBe('token_exchange_failed');
    expect(location).not.toContain('auth-code-abc');
    expect(location).not.toContain(CLIENT_SECRET);
    expect(location).not.toContain('google-id-token');
  });

  it('shows an unavailable message when the API returns a non-JSON gateway error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }));

    const response = await callbackRoute.GET(goodCallbackRequest());

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'google_unavailable'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('answers auth_failed and sets no session cookie when http-server refuses the Google credential', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'INVALID_GOOGLE_TOKEN' }, 401));

    const response = await callbackRoute.GET(goodCallbackRequest());

    expect(new URL(response.headers.get('location') ?? '').searchParams.get('error')).toBe(
      'auth_failed'
    );
    expect(setCookie(response, 'dripl-session')).toBeUndefined();
  });

  it('answers google_unavailable without exposing the code when the API is unreachable', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('fetch failed');
    });

    const response = await callbackRoute.GET(goodCallbackRequest());

    const location = response.headers.get('location') ?? '';
    expect(new URL(location).searchParams.get('error')).toBe('google_unavailable');
    expect(location).not.toContain('auth-code-abc');
  });

  it('sets a same-origin next cookie as the post-login destination', async () => {
    cookieJar.set('oauth_next', '/board/abc');

    const response = await callbackRoute.GET(goodCallbackRequest());

    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/board/abc');
    expect(setCookie(response, 'dripl-session')).toContain('dripl-session-token');
  });

  it.each([
    ['an off-site absolute URL', 'https://attacker.example/steal'],
    ['a protocol-relative URL', '//attacker.example/steal'],
    ['a bare host', 'attacker.example/steal'],
  ])('refuses %s in oauth_next and lands on /dashboard', async (_label, hostileNext) => {
    cookieJar.set('oauth_next', hostileNext);

    const response = await callbackRoute.GET(goodCallbackRequest());

    const location = new URL(response.headers.get('location') ?? '');
    expect(location.origin).toBe(APP_ORIGIN);
    expect(location.pathname).toBe('/dashboard');
    expect(setCookie(response, 'dripl-session')).toContain('dripl-session-token');
  });

  it('sets an HttpOnly, same-site, 7-day session cookie', async () => {
    const response = await callbackRoute.GET(goodCallbackRequest());

    const cookie = setCookie(response, 'dripl-session') ?? '';
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=lax');
    expect(cookie).toContain('Max-Age=604800');
    expect(cookie).toContain('Path=/');
    expect(response.headers.get('location')).not.toContain('dripl-session-token');
  });

  it('marks the session cookie Secure when the request arrived over https', async () => {
    cookieJar.set('oauth_state', 'the-expected-state');
    const httpsRequest = new NextRequest(
      'https://localhost:3000/api/auth/google/callback?code=auth-code-abc&state=the-expected-state'
    );

    const response = await callbackRoute.GET(httpsRequest);

    expect(setCookie(response, 'dripl-session')).toContain('Secure');
  });

  it('marks the session cookie Secure when only x-forwarded-proto says https', async () => {
    cookieJar.set('oauth_state', 'the-expected-state');
    const forwarded = new NextRequest(
      'http://localhost:3000/api/auth/google/callback?code=auth-code-abc&state=the-expected-state',
      { headers: { 'x-forwarded-proto': 'https, http' } }
    );

    const response = await callbackRoute.GET(forwarded);

    expect(setCookie(response, 'dripl-session')).toContain('Secure');
  });

  it('sends one code exchange request to the API with the original callback URL', async () => {
    await callbackRoute.GET(goodCallbackRequest());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_ORIGIN}/api/auth/google`);
    expect(JSON.parse(options.body)).toEqual({
      code: 'auth-code-abc',
      redirectUri: `${APP_ORIGIN}/api/auth/google/callback`,
    });
  });
});
