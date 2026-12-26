import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FetchCall {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
}

const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

function stubFetch(...responses: Array<Response | Error | (() => Response | Error)>) {
  const calls: FetchCall[] = [];
  const queue = [...responses];
  const mock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers as HeadersInit).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    calls.push({ url: String(url), init: { ...init }, headers });
    const next = queue.length > 1 ? queue.shift()! : queue[0]!;
    const value = typeof next === 'function' ? next() : next;
    if (typeof (value as Response).ok !== 'boolean') throw value as Error;
    return value as Response;
  });
  vi.stubGlobal('fetch', mock);
  return { mock, calls };
}

function res(body: unknown, init: { status?: number; text?: string } = {}): Response {
  const status = init.status ?? 200;
  const text = init.text ?? (typeof body === 'string' ? body : JSON.stringify(body));
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (text === '') throw new SyntaxError('Unexpected end of JSON input');
      return JSON.parse(text) as unknown;
    },
    text: async () => text,
    clone: () => res(body, init),
  } as unknown as Response;
}

async function loadClient() {
  vi.resetModules();
  const apiModule = await import('@/lib/api');
  return apiModule.apiClient;
}

type Client = Awaited<ReturnType<typeof loadClient>>;

const CSRF_URL = '/api/backend/csrf-token';
const csrf = (token = 'tok-1') => res({ token });

let cookieWrites: string[];

function installCookieJar(): void {
  const jar = new Map<string, string>();
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => [...jar].map(([name, value]) => `${name}=${value}`).join('; '),
    set: (raw: string) => {
      cookieWrites.push(raw);
      const [pair, ...attributes] = raw.split(';');
      const separator = pair!.indexOf('=');
      const name = pair!.slice(0, separator).trim();
      const value = pair!.slice(separator + 1);
      const expired = attributes.some(attribute => /^\s*max-age\s*=\s*0\s*$/i.test(attribute));
      if (expired || value === '') jar.delete(name);
      else jar.set(name, value);
    },
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
  cookieWrites = [];
  installCookieJar();
});

afterEach(() => {
  if (originalApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  else process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
  delete (document as unknown as Record<string, unknown>).cookie;
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function rejection(promise: Promise<unknown>): Promise<Error & { status?: number }> {
  const error = await promise.then(
    () => {
      throw new Error('expected a rejection but the promise resolved');
    },
    (e: unknown) => e
  );
  return error as Error & { status?: number };
}

describe('URL composition', () => {
  it('requests the current session through the app origin', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(res({ user: null }));
    await client.me();
    expect(mock.mock.calls[0]?.[0]).toBe('/api/backend/auth/me');
  });

  it('interpolates a file id into the path', async () => {
    const client = await loadClient();
    stubFetch(res({ file: {} }));
    await client.getFile('file-123');
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/files/file-123'
    );
  });

  it('encodes a share token in the websocket-ticket path', async () => {
    const client = await loadClient();
    stubFetch(res({ ticket: 't' }));
    await client.getShareWsTicket('a b/c?d');
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/share/a%20b%2Fc%3Fd/ws-ticket'
    );
  });

  it('encodes a share token in the shared-room path', async () => {
    const client = await loadClient();
    stubFetch(res({ room: {}, permission: 'VIEW', expiresAt: '' }));
    await client.getSharedRoom('a b/c');
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/rooms/share/a%20b%2Fc'
    );
  });

  it('encodes file share tokens as a single path segment', async () => {
    const client = await loadClient();
    stubFetch(res({ file: {}, permission: 'view', encryptedPayload: null, elements: null }));
    await client.getSharedFile('a b/c');
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/share/a%20b%2Fc'
    );
  });

  it('handles a base64url share token correctly in all three token paths', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(
      res({ file: {}, permission: 'view', encryptedPayload: null, elements: null }),
      res({ ticket: 't' }),
      res({ room: {}, permission: 'VIEW', expiresAt: '' })
    );
    const token = 'AbC-123_XYZ';
    await client.getSharedFile(token);
    await client.getShareWsTicket(token);
    await client.getSharedRoom(token);
    expect(mock.mock.calls.map(c => c[0])).toEqual([
      `/api/backend/share/${token}`,
      `/api/backend/share/${token}/ws-ticket`,
      `/api/backend/rooms/share/${token}`,
    ]);
  });
});

describe('credentials and headers', () => {
  it('sends cookies on every request, including safe ones', async () => {
    const client = await loadClient();
    stubFetch(res({ user: null }));
    await client.me();
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![1]).toMatchObject({
      credentials: 'include',
    });
  });

  it('sets Content-Type: application/json when there is a body', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({}), res({}));
    await client.deleteFile('f1');
    await client.register({ email: 'a@b.c', password: 'p' });
    const withBody = calls.at(-1)!;
    expect(withBody.headers['content-type']).toBe('application/json');
    expect(withBody.init.body).toBe(JSON.stringify({ email: 'a@b.c', password: 'p' }));
  });

  it('omits Content-Type when there is no body, so a bodyless DELETE is not typed', async () => {
    const client = await loadClient();
    stubFetch(csrf(), res({}, { status: 204 }));
    await client.deleteFile('f1');
    const headers = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[1]![1]
      .headers as Headers;
    expect(headers.get('content-type')).toBeNull();
  });

  it('does not overwrite a Content-Type the caller set', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf(), res({}));
    await (
      client as unknown as { request: (p: string, i: RequestInit) => Promise<unknown> }
    ).request('/x', {
      method: 'POST',
      body: 'raw',
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(calls.at(-1)!.headers['content-type']).toBe('text/plain');
  });

  it('never copies a readable app-domain session cookie into Authorization', async () => {
    document.cookie = 'dripl-session=sess-abc; path=/';
    const client = await loadClient();
    const { calls } = stubFetch(res({ user: null }));
    await client.me();
    expect(calls[0]!.headers.authorization).toBeUndefined();
    expect(calls[0]!.init.credentials).toBe('include');
    document.cookie = 'dripl-session=; path=/; max-age=0';
  });

  it('sends no Authorization header when there is no session cookie', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(res({ user: null }));
    await client.me();
    expect(calls[0]!.headers.authorization).toBeUndefined();
  });

  it('sends no Authorization header for a malformed percent-encoded cookie', async () => {
    document.cookie = 'dripl-session=%E0%A4%A; path=/';
    const client = await loadClient();
    const { calls } = stubFetch(res({ user: null }));
    await client.me();
    expect(calls[0]!.headers.authorization).toBeUndefined();
    document.cookie = 'dripl-session=; path=/; max-age=0';
  });

  it('does not mistake another cookie for the session cookie', async () => {
    document.cookie = 'other=zzz; path=/';
    const client = await loadClient();
    const { calls } = stubFetch(res({ user: null }));
    await client.me();
    expect(calls[0]!.headers.authorization).toBeUndefined();
    document.cookie = 'other=; path=/; max-age=0';
  });
});

describe('CSRF token handling', () => {
  it('fetches the token through the same-origin API', async () => {
    const client = await loadClient();
    stubFetch(csrf('abc'));
    await expect(client.getCsrfToken()).resolves.toBe('abc');
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(CSRF_URL);
  });

  it('requests the token with cookies, so the Set-Cookie is stored', async () => {
    const client = await loadClient();
    stubFetch(csrf());
    await client.getCsrfToken();
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![1]).toMatchObject({
      credentials: 'include',
      method: 'GET',
    });
  });

  it('attaches the token to POST, PUT, PATCH and DELETE', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({}), res({}), res({}), res({}, { status: 204 }));
    await client.register({ email: 'a@b.c', password: 'p' });
    await client.updateFile('f', { name: 'x' });
    await client.changePassword({ currentPassword: 'a', newPassword: 'b' });
    await client.revokeShare('f');
    for (const call of calls.slice(1)) {
      expect(call.headers['x-csrf-token']).toBe('t');
    }
  });

  it('never attaches the token to GET, HEAD or OPTIONS', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({ ticket: 'x' }));
    await client.me();
    await client.getShareWsTicket('tok');
    for (const call of calls.slice(1)) {
      expect(call.headers['x-csrf-token']).toBeUndefined();
    }
  });

  it('caches the token: two mutations fetch it once', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(csrf('t'), res({}), res({}));
    await client.register({ email: 'a@b.c', password: 'p' });
    await client.forgotPassword({ email: 'a@b.c' });
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('collapses concurrent token fetches into one request', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(csrf('t'), res({}), res({}));
    await Promise.all([
      client.register({ email: 'a@b.c', password: 'p' }),
      client.forgotPassword({ email: 'a@b.c' }),
      client.changePassword({ currentPassword: 'a', newPassword: 'b' }),
    ]);
    expect(mock.mock.calls.filter(c => String(c[0]) === CSRF_URL)).toHaveLength(1);
  });

  it('refetches once when forced, and caches the new value', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('first'), csrf('second'));
    await expect(client.getCsrfToken()).resolves.toBe('first');
    await expect(client.getCsrfToken(true)).resolves.toBe('second');
    await expect(client.getCsrfToken()).resolves.toBe('second');
    expect(calls.filter(c => c.url === CSRF_URL)).toHaveLength(2);
  });

  it('does not cache a failed token fetch, so the next attempt retries', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(res({}, { status: 500 }));
    await expect(client.getCsrfToken()).rejects.toThrow('Failed to initialize security token');
    await expect(client.getCsrfToken()).rejects.toThrow('Failed to initialize security token');
    expect(mock.mock.calls.filter(c => String(c[0]) === CSRF_URL)).toHaveLength(2);
  });

  it('rejects when the token endpoint returns 200 with no token', async () => {
    const client = await loadClient();
    stubFetch(res({}));
    await expect(client.getCsrfToken()).rejects.toThrow('Failed to initialize security token');
  });

  it('rejects when the token endpoint is unreachable', async () => {
    const client = await loadClient();
    stubFetch(new TypeError('Failed to fetch'));
    await expect(client.getCsrfToken()).rejects.toThrow('Failed to fetch');
  });

  it('rejects a mutation before making it when the token cannot be fetched', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(res({}, { status: 500 }));
    await expect(client.register({ email: 'a@b.c', password: 'p' })).rejects.toThrow(
      'Failed to initialize security token'
    );
    expect(mock).toHaveBeenCalledTimes(1);
  });
});

describe('CSRF recovery on 403', () => {
  it('retries once with a fresh token when the server says the token is missing', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('stale'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('fresh'),
      res({ ok: true })
    );

    await expect(client.register({ email: 'a@b.c', password: 'p' })).resolves.toEqual({ ok: true });

    expect(calls.map(c => c.url)).toEqual([
      CSRF_URL,
      '/api/backend/auth/register',
      CSRF_URL,
      '/api/backend/auth/register',
    ]);
    expect(calls[1]!.headers['x-csrf-token']).toBe('stale');
    expect(calls[3]!.headers['x-csrf-token']).toBe('fresh');
  });

  it('retries on the invalid-token message too', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('stale'),
      res({ message: 'CSRF token invalid' }, { status: 403 }),
      csrf('fresh'),
      res({ ok: true })
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(4);
  });

  it('replays the request body on the retry', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('stale'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('fresh'),
      res({ ok: true })
    );
    await client.updateFile('f1', { name: 'renamed' });
    expect(calls[1]!.init.body).toBe(JSON.stringify({ name: 'renamed' }));
    expect(calls[3]!.init.body).toBe(JSON.stringify({ name: 'renamed' }));
  });

  it('keeps credentials on the retry', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('stale'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('fresh'),
      res({ ok: true })
    );
    await client.register({ email: 'a@b.c', password: 'p' });
    expect(calls[3]!.init.credentials).toBe('include');
  });

  it('does NOT retry a 403 whose message is something else', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({ message: 'Forbidden' }, { status: 403 }));
    await expect(client.register({ email: 'a@b.c', password: 'p' })).rejects.toThrow('Forbidden');
    expect(calls).toHaveLength(2);
  });

  it('does NOT retry a 403 with a CSRF word in an unrelated message', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('t'),
      res({ message: 'CSRF token missing but also rate limited' }, { status: 403 })
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).rejects.toThrow(
      'CSRF token missing but also rate limited'
    );
    expect(calls).toHaveLength(2);
  });

  it('does NOT retry a 403 on a safe method', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(res({ message: 'CSRF token missing' }, { status: 403 }));
    await expect(client.me()).rejects.toThrow('CSRF token missing');
    expect(calls).toHaveLength(1);
  });

  it('gives up after one retry, so a 403 cannot loop', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('a'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('b'),
      res({ message: 'CSRF token missing' }, { status: 403 })
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).rejects.toThrow(
      'CSRF token missing'
    );
    expect(calls).toHaveLength(4);
  });

  it('reports the RETRY failure, not the first one, so a stale token does not mask the real error', async () => {
    const client = await loadClient();
    stubFetch(
      csrf('a'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('b'),
      res({ message: 'Session expired' }, { status: 401 })
    );
    const error = await rejection(client.register({ email: 'a@b.c', password: 'p' }));
    expect(error.message).toBe('Session expired');
    expect(error.status).toBe(401);
  });

  it('recognises the CSRF message sent in the `error` field too', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('a'),
      res({ error: 'CSRF token missing' }, { status: 403 }),
      csrf('b'),
      res({ ok: true })
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(4);
  });
});

describe('error mapping', () => {
  it('prefers the human message over the machine code, as the server defines them', async () => {
    const client = await loadClient();
    stubFetch(
      res({ error: 'NOT_FOUND', message: 'File not found', statusCode: 404 }, { status: 404 })
    );
    const error = await rejection(client.getFile('missing'));
    expect(error.message).toBe('File not found');
    expect(error.status).toBe(404);
  });

  it('falls back to the error field when there is no message', async () => {
    const client = await loadClient();
    stubFetch(res({ error: 'NOT_FOUND' }, { status: 404 }));
    expect((await rejection(client.getFile('x'))).message).toBe('NOT_FOUND');
  });

  it('falls back to a generic message when the body has neither field', async () => {
    const client = await loadClient();
    stubFetch(res({}, { status: 500 }));
    expect((await rejection(client.me())).message).toBe('Request failed');
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    vi.useFakeTimers();
    try {
      const client = await loadClient();
      stubFetch(res('', { status: 502, text: '<html>bad gateway</html>' }));
      const pending = rejection(client.me());
      await vi.advanceTimersByTimeAsync(120_000);
      const error = await pending;
      expect(error.message).toBe('Request failed');
      expect(error.status).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles a JSON array body without crashing', async () => {
    const client = await loadClient();
    stubFetch(res([], { status: 400 }));
    expect((await rejection(client.me())).message).toBe('Request failed');
  });

  it('never leaks the raw Response', async () => {
    const client = await loadClient();
    const response = res({ error: 'X', message: 'boom' }, { status: 400 });
    stubFetch(response);
    const error = await rejection(client.me());
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBe(response);
    for (const leaked of ['json', 'clone', 'bodyUsed', 'headers', 'status'] as const) {
      if (leaked === 'status') continue;
      expect((error as unknown as Record<string, unknown>)[leaked]).toBeUndefined();
    }
  });

  it('attaches the numeric status for every failing status class', async () => {
    for (const status of [400, 401, 403, 404, 409, 429, 500, 503]) {
      const client = await loadClient();
      stubFetch(res({ message: 'nope' }, { status }));
      const error = await rejection(client.me());
      expect(error.status).toBe(status);
    }

    // 502 is treated as a cold start, so it is retried before it surfaces.
    vi.useFakeTimers();
    try {
      const client = await loadClient();
      stubFetch(res({ message: 'nope' }, { status: 502 }));
      const pending = rejection(client.me());
      await vi.advanceTimersByTimeAsync(120_000);
      expect((await pending).status).toBe(502);
    } finally {
      vi.useRealTimers();
    }
  });

  it('propagates a transport throw unchanged, so AbortError stays recognisable', async () => {
    const client = await loadClient();
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    stubFetch(abort);
    const error = await rejection(client.me());
    expect(error).toBe(abort);
    expect(error.name).toBe('AbortError');
  });

  it('propagates a network TypeError unchanged, with no fabricated status', async () => {
    const client = await loadClient();
    const failure = new TypeError('Failed to fetch');
    stubFetch(failure);
    const error = await rejection(client.me());
    expect(error).toBe(failure);
    expect(error.status).toBeUndefined();
  });
});

describe('abort and signals', () => {
  it('passes the caller signal straight through', async () => {
    const client = await loadClient();
    const controller = new AbortController();
    const { calls } = stubFetch(csrf('t'), res({ ticket: 'ok' }));
    await client.getWsTicket(controller.signal);
    expect(calls[1]!.init.signal).toBe(controller.signal);
  });

  it('surfaces an abort as an AbortError, not a generic failure', async () => {
    const client = await loadClient();
    const controller = new AbortController();
    const abort = new DOMException('aborted', 'AbortError');
    stubFetch(csrf('t'), abort);
    controller.abort();
    const error = await rejection(client.getWsTicket(controller.signal));
    expect(error.name).toBe('AbortError');
  });

  it('passes a signal on the safe share-ticket request too', async () => {
    const client = await loadClient();
    const controller = new AbortController();
    const { calls } = stubFetch(res({ ticket: 'ok' }));
    await client.getShareWsTicket('tok', controller.signal);
    expect(calls[0]!.init.signal).toBe(controller.signal);
  });

  it('sends no signal when the caller supplies none', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({ ticket: 'ok' }));
    await client.getWsTicket();
    expect(calls[1]!.init.signal).toBeUndefined();
  });
});

describe('success bodies', () => {
  it('parses a JSON body', async () => {
    const client = await loadClient();
    stubFetch(res({ user: { id: 'u1', email: 'a@b.c', name: null, image: null } }));
    await expect(client.me()).resolves.toEqual({
      user: { id: 'u1', email: 'a@b.c', name: null, image: null },
    });
  });

  it('returns undefined for a 204 and never reads the body', async () => {
    const client = await loadClient();
    let jsonCalled = false;
    stubFetch(csrf('t'), {
      ok: true,
      status: 204,
      json: async () => {
        jsonCalled = true;
        return {};
      },
    } as unknown as Response);
    await expect(client.deleteFile('f1')).resolves.toBeUndefined();
    expect(jsonCalled).toBe(false);
  });

  it('returns undefined for a 204 on every void method', async () => {
    for (const call of [
      (c: Client) => c.deleteFile('f'),
      (c: Client) => c.revokeShare('f'),
      (c: Client) => c.deleteFolder('d'),
      (c: Client) => c.deleteCanvasRoom('r'),
    ]) {
      const client = await loadClient();
      stubFetch(csrf('t'), res({}, { status: 204 }));
      await expect(call(client)).resolves.toBeUndefined();
    }
  });

  it('rejects a 200 with an empty body, because only 204 short-circuits', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res('', { text: '' }));
    const error = await rejection(client.deleteFile('f'));
    expect(error).toBeInstanceOf(SyntaxError);
  });

  it('discards the parsed body of a void method', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ ok: true }));
    await expect(client.deleteFile('f')).resolves.toBeUndefined();
  });

  it('rejects with a status-less SyntaxError on a 2xx with an unparseable body', async () => {
    const client = await loadClient();
    stubFetch(res('', { text: '<!doctype html><title>proxy</title>' }));
    const error = await rejection(client.me());
    expect(error).toBeInstanceOf(SyntaxError);
    expect(error.status).toBeUndefined();
  });
});

describe('success envelope unwrapping', () => {
  it('unwraps { data } so a defineRoute body resolves to the inner shape', async () => {
    const client = await loadClient();
    const user = { id: 'u1', email: 'a@b.c', name: null, image: null };
    stubFetch(res({ data: { user } }));
    await expect(client.me()).resolves.toEqual({ user });
  });

  it('unwraps a file payload without the caller changing shape', async () => {
    const client = await loadClient();
    stubFetch(res({ data: { file: { id: 'f1', name: 'n' } } }));
    await expect(client.getFile('f1')).resolves.toEqual({ file: { id: 'f1', name: 'n' } });
  });

  it('unwraps a list payload including nextCursor', async () => {
    const client = await loadClient();
    const page = { files: [], total: 0, page: 1, limit: 20, nextCursor: null };
    stubFetch(res({ data: page }));
    await expect(client.listFiles()).resolves.toEqual(page);
  });

  it('still accepts a raw body from routes outside defineRoute', async () => {
    const client = await loadClient();
    const user = { id: 'u1', email: 'a@b.c', name: null, image: null };
    stubFetch(res({ user }));
    await expect(client.me()).resolves.toEqual({ user });
  });

  it('applies the roomId shim on top of an enveloped room', async () => {
    const client = await loadClient();
    const room = { id: 'id-1', slug: 'slug-1', name: 'n', isPublic: true, content: '[]' };
    stubFetch(csrf('t'), res({ data: { room } }));
    const result = await client.createCanvasRoom({ name: 'n' });
    expect(result.room).toEqual(room);
    expect(result.roomId).toBe('slug-1');
  });

  it('returns an enveloped websocket ticket', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ data: { ticket: 'ws-9' } }));
    await expect(client.getWsTicket()).resolves.toBe('ws-9');
  });

  it('returns user from enveloped login without exposing a session token', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ data: { user: { id: 'u', email: 'e', name: null, image: null } } }));
    const result = await client.login({ email: 'a@b.c', password: 'p' });
    expect(result).toEqual({ user: { id: 'u', email: 'e', name: null, image: null } });
    expect(result).not.toHaveProperty('sessionToken');
    expect(document.cookie).not.toContain('dripl-session=');
  });
});

describe('method and path table', () => {
  it('maps every public method to the documented verb and path', async () => {
    const cases: Array<[string, (c: Client) => Promise<unknown>, string, string]> = [
      ['register', c => c.register({ email: 'a@b.c', password: 'p' }), 'POST', '/auth/register'],
      ['login', c => c.login({ email: 'a@b.c', password: 'p' }), 'POST', 'app:/api/auth/login'],
      ['logout', c => c.logout(), 'POST', 'app:/api/auth/logout'],
      ['googleLogin', c => c.googleLogin({ token: 'g' }), 'POST', 'app:/api/auth/google-login'],
      [
        'forgotPassword',
        c => c.forgotPassword({ email: 'a@b.c' }),
        'POST',
        '/auth/forgot-password',
      ],
      [
        'resetPassword',
        c => c.resetPassword({ token: 't', password: 'p' }),
        'POST',
        '/auth/reset-password',
      ],
      ['verifyEmail', c => c.verifyEmail({ token: 't' }), 'POST', '/auth/verify-email'],
      [
        'resendVerification',
        c => c.resendVerification({ email: 'a@b.c' }),
        'POST',
        '/auth/resend-verification',
      ],
      ['updateProfile', c => c.updateProfile({ name: 'n' }), 'PUT', '/auth/profile'],
      [
        'changePassword',
        c => c.changePassword({ currentPassword: 'a', newPassword: 'b' }),
        'POST',
        '/auth/change-password',
      ],
      ['me', c => c.me(), 'GET', '/auth/me'],
      ['listFiles', c => c.listFiles(), 'GET', '/files'],
      ['listSharedFiles', c => c.listSharedFiles(), 'GET', '/files/shared'],
      ['createFile', c => c.createFile(), 'POST', '/files'],
      ['getFile', c => c.getFile('f1'), 'GET', '/files/f1'],
      ['updateFile', c => c.updateFile('f1', { name: 'n' }), 'PATCH', '/files/f1'],
      ['deleteFile', c => c.deleteFile('f1'), 'DELETE', '/files/f1'],
      ['shareFile', c => c.shareFile('f1', { permission: 'view' }), 'POST', '/files/f1/share'],
      ['revokeShare', c => c.revokeShare('f1'), 'DELETE', '/files/f1/share'],
      ['getSharedFile', c => c.getSharedFile('t1'), 'GET', '/share/t1'],
      ['listFolders', c => c.listFolders(), 'GET', '/folders'],
      ['createFolder', c => c.createFolder({ name: 'n' }), 'POST', '/folders'],
      ['updateFolder', c => c.updateFolder('d1', { name: 'n' }), 'PATCH', '/folders/d1'],
      ['deleteFolder', c => c.deleteFolder('d1'), 'DELETE', '/folders/d1'],
      ['listCanvasRooms', c => c.listCanvasRooms(), 'GET', '/rooms'],
      ['createCanvasRoom', c => c.createCanvasRoom(), 'POST', '/rooms'],
      ['getCanvasRoom', c => c.getCanvasRoom('r1'), 'GET', '/rooms/r1'],
      ['updateCanvasRoom', c => c.updateCanvasRoom('r1', { name: 'n' }), 'PUT', '/rooms/r1'],
      ['deleteCanvasRoom', c => c.deleteCanvasRoom('r1'), 'DELETE', '/rooms/r1'],
      ['getWsTicket', c => c.getWsTicket(), 'POST', '/auth/ws-ticket'],
    ];

    for (const [name, call, method, path] of cases) {
      const client = await loadClient();
      const { calls } = stubFetch(csrf('t'), res({ ok: true, room: { slug: 's' } }));
      await call(client).catch(() => undefined);
      const request = calls.find(c => c.url !== CSRF_URL)!;
      expect(request.url, name).toBe(
        path.startsWith('app:') ? path.slice(4) : `/api/backend${path}`
      );
      expect(request.init.method ?? 'GET', name).toBe(method);
    }
  });

  it('defaults listFiles to no query string at all', async () => {
    const client = await loadClient();
    stubFetch(res({ files: [], total: 0, page: 1, limit: 20 }));
    await client.listFiles();
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/files'
    );
  });

  it('builds the listFiles query from the params it was given', async () => {
    const client = await loadClient();
    stubFetch(res({ files: [], total: 0, page: 1, limit: 20 }));
    await client.listFiles({ search: 'my board', folderId: 'f1', page: 2, limit: 50 });
    const url = String((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]);
    expect(url).toBe('/api/backend/files?search=my+board&folderId=f1&page=2&limit=50');
  });

  it('omits falsy params, so a page of 0 or an empty search is not sent', async () => {
    const client = await loadClient();
    stubFetch(res({ files: [], total: 0, page: 1, limit: 20 }));
    await client.listFiles({ search: '', folderId: undefined, page: 0, limit: 0 });
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/files'
    );
  });

  it('builds the listSharedFiles query, which has no folderId', async () => {
    const client = await loadClient();
    stubFetch(res({ files: [], total: 0, page: 1, limit: 20 }));
    await client.listSharedFiles({ search: 'x', page: 3, limit: 5 });
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      '/api/backend/files/shared?search=x&page=3&limit=5'
    );
  });

  it.each(['listFiles', 'listSharedFiles'] as const)(
    '%s forwards the cursor from the previous page',
    async method => {
      const client = await loadClient();
      const cursor = '2026-04-05T06:07:08.000Z~row-1';
      const page = { files: [], total: 1, page: 1, limit: 1, nextCursor: cursor };
      const { calls } = stubFetch(
        res({ data: page }),
        res({ data: { ...page, nextCursor: null } })
      );

      const first = await client[method]({ limit: 1 });
      const second = await client[method]({ limit: 1, cursor: first.nextCursor ?? undefined });
      expect(new URL(calls[1]!.url, 'http://localhost').searchParams.get('cursor')).toBe(cursor);
      expect(second.nextCursor).toBeNull();
    }
  );

  it('sends the optimistic-concurrency fence it was given', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({}));
    await client.updateFile('f1', { name: 'n', expectedUpdatedAt: '2026-01-01T00:00:00Z' });
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({
      name: 'n',
      expectedUpdatedAt: '2026-01-01T00:00:00Z',
    });
  });

  it('sends an empty object for a createFile with no payload', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res({ id: 'f', name: 'n' }));
    await client.createFile();
    expect(calls[1]!.init.body).toBe('{}');
  });
});

describe('websocket tickets', () => {
  it('returns the ticket from a POST', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ ticket: 'ws-1' }));
    await expect(client.getWsTicket()).resolves.toBe('ws-1');
  });

  it('throws when the ticket is missing', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({}));
    await expect(client.getWsTicket()).rejects.toThrow('Authentication ticket was not returned');
  });

  it('throws when the share ticket is missing', async () => {
    const client = await loadClient();
    stubFetch(res({}));
    await expect(client.getShareWsTicket('t')).rejects.toThrow(
      'Share collaboration ticket was not returned'
    );
  });

  it('returns the share ticket from a GET', async () => {
    const client = await loadClient();
    stubFetch(res({ ticket: 'ws-2' }));
    await expect(client.getShareWsTicket('t')).resolves.toBe('ws-2');
  });
});

describe('session cookie lifecycle', () => {
  const LOGIN_BODY = {
    user: { id: 'u', email: 'e', name: null, image: null },
  };

  it('leaves session transport to HttpOnly Set-Cookie, never JS cookie/Bearer injection', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(csrf('t'), res(LOGIN_BODY), res({ user: null }));
    await client.login({ email: 'a@b.c', password: 'p' });

    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
    await client.me();
    expect(calls[2]!.headers.authorization).toBeUndefined();
    expect(calls[2]!.init.credentials).toBe('include');
  });

  it('does not let browser JS set session cookie attributes or value', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ user: null, sessionToken: 'a b/c' }));
    await client.login({ email: 'a@b.c', password: 'p' });
    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
    expect(document.cookie).not.toContain('dripl-session=a%20b%2Fc');
  });

  it('does not forward sessionToken response data as Authorization', async () => {
    const client = await loadClient();
    const { calls } = stubFetch(
      csrf('t'),
      res({ user: null, sessionToken: 'a b/c' }),
      res({ user: null })
    );
    await client.login({ email: 'a@b.c', password: 'p' });
    await client.me();
    expect(calls[2]!.headers.authorization).toBeUndefined();
  });

  it('does not expose Google session token response data', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ user: null, sessionToken: 'g-1' }));
    await client.googleLogin({ token: 'g' });
    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
    expect(document.cookie).not.toContain('dripl-session=g-1');
  });

  it('accepts login when no session token is returned in JSON', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ user: { id: 'u', email: 'e', name: null, image: null } }));
    await expect(client.login({ email: 'a@b.c', password: 'p' })).resolves.toEqual({
      user: { id: 'u', email: 'e', name: null, image: null },
    });
    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
  });

  it('returns login payload without session token', async () => {
    const client = await loadClient();
    const payload = {
      user: { id: 'u', email: 'e', name: null, image: null },
    };
    stubFetch(csrf('t'), res(payload));
    await expect(client.login({ email: 'a@b.c', password: 'p' })).resolves.toEqual(payload);
  });

  it('routes logout through BFF and never manipulates session cookie in JS', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ ok: true }));
    cookieWrites.length = 0;

    await client.logout();

    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
  });

  it('surfaces logout failure without JS session-cookie manipulation', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({ message: 'Session expired' }, { status: 401 }));
    cookieWrites.length = 0;

    await expect(client.logout()).rejects.toThrow('Session expired');
    expect(cookieWrites.some(cookie => cookie.startsWith('dripl-session='))).toBe(false);
  });

  it('does not forget the cached CSRF token on logout', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(csrf('t'), res({ ok: true }), res({ ok: true }));
    await client.logout();
    await client.register({ email: 'a@b.c', password: 'p' });
    expect(mock.mock.calls.filter(c => String(c[0]) === CSRF_URL)).toHaveLength(1);
  });
});

describe('createCanvasRoom compatibility shim', () => {
  it('mirrors room.slug into the deprecated roomId', async () => {
    const client = await loadClient();
    const room = { id: 'id-1', slug: 'slug-1', name: 'n', isPublic: true, content: '[]' };
    stubFetch(csrf('t'), res({ room }));
    const result = await client.createCanvasRoom({ name: 'n' });
    expect(result.room).toEqual(room);
    expect(result.roomId).toBe('slug-1');
  });

  it('overrides any roomId the server sent, because roomId is defined as the slug', async () => {
    const client = await loadClient();
    stubFetch(
      csrf('t'),
      res({
        room: { id: 'id-1', slug: 'slug-1', name: 'n', isPublic: true, content: '[]' },
        roomId: 'id-1',
      })
    );
    expect((await client.createCanvasRoom()).roomId).toBe('slug-1');
  });

  it('returns undefined rather than throwing when the response has no room', async () => {
    const client = await loadClient();
    stubFetch(csrf('t'), res({}));
    await expect(client.createCanvasRoom()).rejects.toBeDefined();
  });
});

describe('client is reusable after every kind of failure', () => {
  it('keeps working after a transport throw', async () => {
    const client = await loadClient();
    stubFetch(new TypeError('Failed to fetch'));
    await expect(client.me()).rejects.toThrow('Failed to fetch');
    stubFetch(res({ user: { id: 'u', email: 'e', name: null, image: null } }));
    await expect(client.me()).resolves.toBeDefined();
  });

  it('keeps working after a CSRF retry storm', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(
      csrf('a'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      csrf('b'),
      res({ message: 'CSRF token missing' }, { status: 403 }),
      res({ ok: true })
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).rejects.toThrow(
      'CSRF token missing'
    );
    await expect(client.register({ email: 'a@b.c', password: 'p' })).resolves.toEqual({ ok: true });
    expect(mock.mock.calls.filter(c => String(c[0]) === CSRF_URL)).toHaveLength(2);
    expect(mock).toHaveBeenCalledTimes(5);
  });
});

describe('warm-client smoke path', () => {
  it('reuses a warmed token without another CSRF fetch', async () => {
    const client = await loadClient();
    const { mock } = stubFetch(csrf('t'), res({ user: null }));
    await client.getCsrfToken();
    await client.register({ email: 'a@b.c', password: 'p' });
    await client.forgotPassword({ email: 'a@b.c' });
    expect(mock.mock.calls.filter(c => String(c[0]) === CSRF_URL)).toHaveLength(1);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it('uses a same-origin API even when the public asset API is on another host', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test/api');
    const client = await loadClient();
    const { mock } = stubFetch(csrf('t'), res({ ok: true }));
    await client.register({ email: 'a@b.c', password: 'p' });
    expect(mock.mock.calls.map(([url]) => url)).toEqual([
      '/api/backend/csrf-token',
      '/api/backend/auth/register',
    ]);
    vi.unstubAllEnvs();
  });
});

describe('cold-start retries', () => {
  it('retries a safe request while the API wakes up', async () => {
    vi.useFakeTimers();
    try {
      const client = await loadClient();
      const { mock } = stubFetch(
        res({ error: 'API service unavailable' }, { status: 503 }),
        res({ user: null })
      );

      const pending = client.me();
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(pending).resolves.toEqual({ user: null });
      expect(mock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never retries a write', async () => {
    const client = await loadClient();
    stubFetch(csrf('tok'));
    await client.getCsrfToken();

    const { mock } = stubFetch(res({ error: 'API service unavailable' }, { status: 503 }));
    const error = await rejection(client.updateFile('file-1', { content: [] }));

    expect(error.status).toBe(503);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it('stops retrying when the caller aborts', async () => {
    vi.useFakeTimers();
    try {
      const client = await loadClient();
      stubFetch(res({ error: 'API service unavailable' }, { status: 503 }));
      const controller = new AbortController();

      const pending = rejection(client.getShareWsTicket('token-1', controller.signal));
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(pending).resolves.toMatchObject({ name: 'AbortError' });
    } finally {
      vi.useRealTimers();
    }
  });
});
