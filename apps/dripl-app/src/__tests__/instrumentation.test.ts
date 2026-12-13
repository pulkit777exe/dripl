import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentryCaptureRequestError = vi.hoisted(() =>
  vi.fn<(error: unknown, request: RequestInfo, errorContext: ErrorContext) => void>()
);

type RequestInfo = {
  path: string;
  method: string;
  headers: Record<string, string | string[] | undefined>;
};
type ErrorContext = { routerKind: string; routePath: string; routeType: string };

vi.mock('@sentry/nextjs', () => ({
  captureRequestError: sentryCaptureRequestError,
  init: vi.fn(),
}));

const initializeDb = vi.hoisted(() => vi.fn<() => Promise<void>>());

vi.mock('@dripl/db', () => ({ initializeDb }));

const imported: string[] = [];

let orderLog: string[] | null = null;

const SERVER_CONFIG = new URL('../../sentry.server.config.ts', import.meta.url).pathname;
const EDGE_CONFIG = new URL('../../sentry.edge.config.ts', import.meta.url).pathname;

async function loadRegister(): Promise<() => Promise<void>> {
  vi.doMock(SERVER_CONFIG, () => {
    imported.push('sentry.server.config');
    orderLog?.push('server-config');
    return {};
  });
  vi.doMock(EDGE_CONFIG, () => {
    imported.push('sentry.edge.config');
    orderLog?.push('edge-config');
    return {};
  });
  const instrumentation = await import('@/instrumentation');
  return instrumentation.register;
}

const originalRuntime = process.env.NEXT_RUNTIME;
const originalDatabaseUrl = process.env.DATABASE_URL;

describe('register', () => {
  beforeEach(() => {
    imported.length = 0;
    orderLog = null;
    vi.resetModules();
    initializeDb.mockReset();
    initializeDb.mockResolvedValue(undefined);
    sentryCaptureRequestError.mockClear();
  });

  afterEach(() => {
    vi.doUnmock(SERVER_CONFIG);
    vi.doUnmock(EDGE_CONFIG);
    if (originalRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = originalRuntime;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it('loads the server config in the nodejs runtime', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    delete process.env.DATABASE_URL;

    await (
      await loadRegister()
    )();

    expect(imported).toContain('sentry.server.config');
    expect(imported).not.toContain('sentry.edge.config');
  });

  it('loads the edge config in the edge runtime', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    delete process.env.DATABASE_URL;

    await (
      await loadRegister()
    )();

    expect(imported).toContain('sentry.edge.config');
    expect(imported).not.toContain('sentry.server.config');
  });

  it.each([
    ['an unset runtime', undefined],
    ['an unrecognised runtime', 'workerd'],
    ['an empty runtime', ''],
  ])('loads no config for %s', async (_label, runtime) => {
    if (runtime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = runtime;

    await (
      await loadRegister()
    )();

    expect(imported).toEqual([]);
  });

  it('initialises the database on nodejs when DATABASE_URL is configured', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/dripl';

    await (
      await loadRegister()
    )();

    expect(initializeDb).toHaveBeenCalledTimes(1);
    expect(imported).toEqual(['sentry.server.config']);
  });

  it.each([
    ['a missing URL', undefined],
    ['an empty URL', ''],
  ])('boots without the database when there is %s', async (_label, url) => {
    process.env.NEXT_RUNTIME = 'nodejs';
    if (url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = url;

    await (
      await loadRegister()
    )();

    expect(initializeDb).not.toHaveBeenCalled();
    expect(imported).toEqual(['sentry.server.config']);
  });

  it('never touches the database in the edge runtime, even with a URL configured', async () => {
    process.env.NEXT_RUNTIME = 'edge';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/dripl';

    await (
      await loadRegister()
    )();

    expect(initializeDb).not.toHaveBeenCalled();
  });

  it('loads the config only after the database initialisation has settled', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/dripl';
    const order: string[] = [];
    orderLog = order;
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    initializeDb.mockImplementation(async () => {
      order.push('db-start');
      await gate;
      order.push('db-settled');
    });
    const register = await loadRegister();

    const pending = register().then(() => {
      order.push('register-resolved');
    });

    await vi.waitFor(() => expect(initializeDb).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['db-start']);

    release();
    await pending;

    expect(order).toEqual(['db-start', 'db-settled', 'server-config', 'register-resolved']);
    expect(imported).toEqual(['sentry.server.config']);
    orderLog = null;
  });

  it('propagates a database initialisation failure rather than swallowing it', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/dripl';
    initializeDb.mockRejectedValue(new Error('DATABASE_URL is unreachable'));

    const register = await loadRegister();

    await expect(register()).rejects.toThrow('DATABASE_URL is unreachable');
    expect(imported).toEqual([]);
  });

  it('is safe to call with neither env var set', async () => {
    delete process.env.NEXT_RUNTIME;
    delete process.env.DATABASE_URL;

    const register = await loadRegister();

    await expect(register()).resolves.toBeUndefined();
    expect(initializeDb).not.toHaveBeenCalled();
  });
});

describe('onRequestError', () => {
  beforeEach(() => {
    sentryCaptureRequestError.mockClear();
  });

  it('is Sentry captureRequestError itself, by identity', async () => {
    const { onRequestError } = await import('@/instrumentation');

    expect(onRequestError).toBe(sentryCaptureRequestError);
  });

  it('forwards the error, the request and the router context unchanged', async () => {
    const { onRequestError } = await import('@/instrumentation');
    const error = new Error('route exploded');
    const request: RequestInfo = {
      path: '/dashboard',
      method: 'GET',
      headers: { accept: 'text/html' },
    };
    const errorContext: ErrorContext = {
      routerKind: 'App Router',
      routePath: '/dashboard',
      routeType: 'render',
    };

    const result = onRequestError(error, request, errorContext);

    expect(sentryCaptureRequestError).toHaveBeenCalledTimes(1);
    expect(sentryCaptureRequestError.mock.calls[0]![0]).toBe(error);
    expect(sentryCaptureRequestError.mock.calls[0]![1]).toBe(request);
    expect(sentryCaptureRequestError.mock.calls[0]![2]).toBe(errorContext);
    expect(result).toBeUndefined();
  });
});
