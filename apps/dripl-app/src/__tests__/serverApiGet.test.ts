import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ServerApiError, serverApiError, serverApiGet } from '@/lib/server/api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3002/api';

describe('serverApiGet', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the session as a bearer header and returns the parsed body', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ files: [{ id: 'f1' }] }));

    const body = await serverApiGet<{ files: Array<{ id: string }> }>('/files', {
      token: 'token-abc',
      cache: 'no-store',
    });

    expect(body).toEqual({ files: [{ id: 'f1' }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_BASE}/files`);
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-abc');
    expect(headers.get('Accept')).toBe('application/json');
  });

  it('passes the caller cache policy through to fetch', async () => {
    await serverApiGet('/files', { token: 't', cache: 'no-store' });

    expect(fetchMock.mock.calls[0]?.[1]?.cache).toBe('no-store');
  });

  it('forwards the abort signal when one is given', async () => {
    const controller = new AbortController();

    await serverApiGet('/files', { token: 't', cache: 'no-store', signal: controller.signal });

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
  });

  it('omits the signal entirely when none is given', async () => {
    await serverApiGet('/files', { token: 't', cache: 'no-store' });

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeUndefined();
  });

  it('makes an anonymous request with no Authorization header when the token is null', async () => {
    await serverApiGet<{ readOnly: boolean }>('/share/abc', { token: null, cache: 'no-store' });

    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.has('Authorization')).toBe(false);
  });

  it('appends the path to the configured API base exactly once', async () => {
    await serverApiGet('/folders/1/files?page=2', { token: 't', cache: 'no-store' });

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${API_BASE}/folders/1/files?page=2`);
    expect(fetchMock.mock.calls[0]?.[0]).not.toContain('//folders');
  });

  it('throws a ServerApiError carrying the upstream status but not its body', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: 'unauthorized', message: 'Session expired', stack: '/srv/app.ts' }, 401)
    );

    const error = await serverApiGet('/files', { token: 't', cache: 'no-store' }).then(
      () => null,
      (e: unknown) => e
    );

    expect(error).toBeInstanceOf(ServerApiError);
    const apiError = error as ServerApiError;
    expect(apiError.status).toBe(401);
    expect(apiError.message).toBe('Session expired');
    expect(apiError.message).not.toContain('/srv/app.ts');
    expect(apiError.name).toBe('ServerApiError');
    expect(apiError).toBeInstanceOf(Error);
  });

  it('keeps a 5xx distinct from a 4xx so a page can tell an outage from a refusal', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: 'boom' }, 500));

    const error = (await serverApiGet('/files', { token: 't', cache: 'no-store' }).then(
      () => null,
      (e: unknown) => e
    )) as ServerApiError;

    expect(error.status).toBe(500);
    expect(serverApiError(error, [401, 403])).toBe(false);
    expect(serverApiError(error, [500])).toBe(true);
  });

  it.each([
    [
      'prefers message over error',
      { message: 'from message', error: 'from error' },
      'from message',
    ],
    ['falls back to error', { error: 'from error' }, 'from error'],
    ['falls back to a generic line when neither is present', { status: 'nope' }, 'Request failed'],
  ])('%s', async (_label, body, expected) => {
    fetchMock.mockResolvedValue(jsonResponse(body, 400));

    const error = (await serverApiGet('/files', { token: 't', cache: 'no-store' }).then(
      () => null,
      (e: unknown) => e
    )) as ServerApiError;

    expect(error.message).toBe(expected);
  });

  it('reports a generic message when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>500 Internal Server Error</html>', {
        status: 500,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    const error = (await serverApiGet('/files', { token: 't', cache: 'no-store' }).then(
      () => null,
      (e: unknown) => e
    )) as ServerApiError;

    expect(error.status).toBe(500);
    expect(error.message).toBe('Request failed');
  });

  it('reports a generic message when the error body is an empty string', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));

    const error = (await serverApiGet('/files', { token: 't', cache: 'no-store' }).then(
      () => null,
      (e: unknown) => e
    )) as ServerApiError;

    expect(error.status).toBe(503);
    expect(error.message).toBe('Request failed');
  });

  it('does not call errorMessage on a successful response', async () => {
    const json = vi.spyOn(Response.prototype, 'json');
    fetchMock.mockResolvedValue(jsonResponse({ files: [] }));

    await serverApiGet('/files', { token: 't', cache: 'no-store' });

    expect(json).toHaveBeenCalledTimes(1);
    json.mockRestore();
  });
});

describe('serverApiError', () => {
  it('matches only a ServerApiError whose status is in the list', () => {
    expect(serverApiError(new ServerApiError(401, 'x'), [401, 403])).toBe(true);
    expect(serverApiError(new ServerApiError(403, 'x'), [401, 403])).toBe(true);
    expect(serverApiError(new ServerApiError(404, 'x'), [401, 403])).toBe(false);
  });

  it.each([
    ['a plain Error', new Error('socket hang up')],
    ['a non-Error value', 'unauthorized'],
    ['null', null],
    ['undefined', undefined],
    ['an object with a status field', Object.assign(new Error('x'), { status: 401 })],
  ])('does not match %s', (_label, thrown) => {
    expect(serverApiError(thrown, [401, 403])).toBe(false);
  });

  it('requires a non-empty status list to match anything', () => {
    expect(serverApiError(new ServerApiError(401, 'x'), [])).toBe(false);
  });

  it('accepts a readonly tuple of statuses', () => {
    const statuses = [401, 403, 500] as const;
    expect(serverApiError(new ServerApiError(500, 'x'), statuses)).toBe(true);
  });
});
