import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@upstash/redis', () => ({ Redis: class FakeRedis {} }));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class FakeRatelimit {
    static slidingWindow() {
      return {};
    }
    async limit() {
      return { success: true, remaining: 999, reset: Date.now() + 60_000 };
    }
  },
}));

vi.mock('@dripl/db', () => ({
  db: { $queryRaw: vi.fn(async () => [{ ok: 1 }]) },
  initializeDb: async () => {},
}));

import { createApp } from '../app';

const app = createApp();

describe('GET /metrics', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns metrics in non-production when no token is configured', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('METRICS_TOKEN', '');
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('uptime');
  });

  it('returns 404 in production when no token is configured', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', '');
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(404);
  });

  it('requires bearer token when METRICS_TOKEN is set', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', 'secret-metrics-token');
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(401);
  });

  it('returns metrics when correct bearer token is provided', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('METRICS_TOKEN', 'secret-metrics-token');
    const res = await request(app)
      .get('/metrics')
      .set('Authorization', 'Bearer secret-metrics-token');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('memoryUsageMB');
  });
});
