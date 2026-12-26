import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

const dbMock = {
  initializeDb: vi.fn().mockResolvedValue(undefined),
  $disconnect: vi.fn().mockResolvedValue(undefined),
  $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]),
  file: {
    findFirst: vi.fn(),
    findUnique: vi.fn().mockResolvedValue(null),
    updateManyAndReturn: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
  },
  canvasRoom: {
    findUnique: vi.fn().mockResolvedValue(null),
    updateManyAndReturn: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
  },
};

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

describe('ws /metrics auth', () => {
  let server: import('node:http').Server;
  let stopForTests: () => Promise<void>;
  let base: string;

  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('RUN_WS_INTEGRATION', 'true');
    vi.stubEnv('DATABASE_URL', 'postgres://test:test@127.0.0.1:5432/test');
    vi.stubEnv('INTERNAL_SECRET', 'ws-metrics-internal');
    vi.stubEnv('HTTP_SERVER_URL', 'http://127.0.0.1:3999');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('WS_PORT', '0');
    vi.stubEnv('PORT', '0');
    vi.stubEnv('METRICS_TOKEN', '');
    vi.resetModules();

    const module = await import('../index');
    server = module.server;
    stopForTests = module.stopForTests;
    if (!server.listening) await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
  }, 30_000);

  afterAll(async () => {
    await stopForTests?.();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('returns metrics in non-production when no token is configured', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('METRICS_TOKEN', '');
    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty('activeRooms');
  });

  it('returns 404 in production when no token is configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', '');
    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(404);
  });

  it('requires bearer token when METRICS_TOKEN is set', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', 'secret-metrics-token');
    const res = await fetch(`${base}/metrics`);
    expect(res.status).toBe(401);
  });

  it('returns metrics when correct bearer token is provided', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', 'secret-metrics-token');
    const res = await fetch(`${base}/metrics`, {
      headers: { Authorization: 'Bearer secret-metrics-token' },
    });
    expect(res.status).toBe(200);
  });
});
