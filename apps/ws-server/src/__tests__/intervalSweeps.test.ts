import { afterEach, describe, expect, it, vi } from 'vitest';

const lifecycleSpies = vi.hoisted(() => ({
  runHeartbeatTick: vi.fn(),
  runAuthorizationSweep: vi.fn(),
  runPeriodicSave: vi.fn(async () => undefined),
  runLockSweep: vi.fn(),
  runReconciliation: vi.fn(async () => undefined),
}));

vi.mock('../lifecycle', async importOriginal => {
  const actual = await importOriginal<typeof import('../lifecycle')>();
  return { ...actual, ...lifecycleSpies };
});

const dbMock = vi.hoisted(() => ({
  initializeDb: vi.fn().mockResolvedValue(undefined),
  $disconnect: vi.fn().mockResolvedValue(undefined),
  $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]),
  file: {
    findFirst: vi.fn(),
    findUnique: vi.fn().mockResolvedValue(null),
    updateManyAndReturn: vi.fn(),
  },
  canvasRoom: { findUnique: vi.fn().mockResolvedValue(null), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock, initializeDb: dbMock.initializeDb }));

vi.mock('../redis', () => ({
  acquireRoomLease: vi.fn(async () => 'acquired' as const),
  renewRoomLease: vi.fn(async () => 'renewed' as const),
  releaseRoomLease: vi.fn(async () => 'released' as const),
  isRedisAvailable: () => false,
  subscribeToRoom: vi.fn(),
  unsubscribeFromRoom: vi.fn(),
  publishToRoom: vi.fn(async () => undefined),
}));

const env: Record<string, string> = {
  NODE_ENV: 'test',
  RUN_WS_INTEGRATION: 'false',
  DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
  INTERNAL_SECRET: 'ws-intervals-internal',
  HTTP_SERVER_URL: 'http://127.0.0.1:3999',
  FRONTEND_URL: 'http://localhost:3000',
  NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  WS_PORT: '0',
  PORT: '0',
  UPSTASH_REDIS_REST_URL: '',
  UPSTASH_REDIS_REST_TOKEN: '',
};

let stopImportedServer: (() => Promise<void>) | undefined;

async function importServerWithFakeIntervals(saveInterval = '') {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.stubEnv('PERIODIC_SAVE_INTERVAL_MS', saveInterval);
  vi.resetModules();
  const module = await import('../index');
  stopImportedServer = module.stopForTests;
  return module.wss;
}

async function stopServer(): Promise<void> {
  const stop = stopImportedServer;
  stopImportedServer = undefined;
  await stop?.();
}

describe('interval wiring', () => {
  afterEach(async () => {
    await stopServer();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('runs the periodic save sweep on its interval', async () => {
    await importServerWithFakeIntervals();

    vi.advanceTimersByTime(15_000);
    expect(lifecycleSpies.runPeriodicSave).toHaveBeenCalled();
  });

  it('honours a configured periodic save interval', async () => {
    await importServerWithFakeIntervals('3000');

    vi.advanceTimersByTime(2_999);
    expect(lifecycleSpies.runPeriodicSave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lifecycleSpies.runPeriodicSave).toHaveBeenCalledTimes(1);
  });

  it('runs the lock sweep on its 5s interval', async () => {
    await importServerWithFakeIntervals();

    vi.advanceTimersByTime(5_000);
    expect(lifecycleSpies.runLockSweep).toHaveBeenCalled();
  });

  it('runs the authorization sweep on its 15s interval', async () => {
    await importServerWithFakeIntervals();

    vi.advanceTimersByTime(15_000);
    expect(lifecycleSpies.runAuthorizationSweep).toHaveBeenCalled();
  });

  it('runs the heartbeat sweep with the live client set', async () => {
    const wss = await importServerWithFakeIntervals();

    vi.advanceTimersByTime(30_000);

    expect(lifecycleSpies.runHeartbeatTick).toHaveBeenCalledTimes(1);
    const arg = lifecycleSpies.runHeartbeatTick.mock.calls[0]?.[0];
    expect(arg).toBe(wss.clients);
  });

  it('runs the reconciliation sweep on its 60s interval', async () => {
    await importServerWithFakeIntervals();

    vi.advanceTimersByTime(60_000);
    expect(lifecycleSpies.runReconciliation).toHaveBeenCalled();
  });

  it('repeats every sweep on its interval rather than firing once', async () => {
    await importServerWithFakeIntervals();

    vi.advanceTimersByTime(15_000 * 3);

    expect(lifecycleSpies.runPeriodicSave).toHaveBeenCalledTimes(3);
    expect(lifecycleSpies.runLockSweep).toHaveBeenCalledTimes(9);
    expect(lifecycleSpies.runAuthorizationSweep).toHaveBeenCalledTimes(3);
  });

  it('stops every sweep when the server is stopped', async () => {
    await importServerWithFakeIntervals();
    vi.advanceTimersByTime(30_000);
    vi.clearAllMocks();

    await stopServer();
    vi.advanceTimersByTime(120_000);

    expect(lifecycleSpies.runHeartbeatTick).not.toHaveBeenCalled();
    expect(lifecycleSpies.runPeriodicSave).not.toHaveBeenCalled();
    expect(lifecycleSpies.runLockSweep).not.toHaveBeenCalled();
    expect(lifecycleSpies.runAuthorizationSweep).not.toHaveBeenCalled();
    expect(lifecycleSpies.runReconciliation).not.toHaveBeenCalled();
  });

  it('creates exactly five intervals, and no more', async () => {
    await importServerWithFakeIntervals();
    expect(vi.getTimerCount()).toBe(5);
  });
});
