import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const upstashRate = vi.hoisted(() => ({
  limitImpl: (async (_id: string) => ({
    success: true,
    remaining: 9,
    reset: Date.now() + 60_000,
  })) as (
    id: string
  ) => Promise<{ success: boolean; remaining?: number; reset?: number; reason?: string }>,
  built: [] as unknown[],
}));

vi.mock('@upstash/redis', () => ({
  Redis: class Redis {
    constructor(config: unknown) {
      void config;
    }
  },
}));

vi.mock('@upstash/ratelimit', () => {
  class Ratelimit {
    constructor(config: unknown) {
      upstashRate.built.push(config);
    }
    static slidingWindow(max: number, window: string) {
      return { max, window };
    }
    async limit(id: string) {
      return upstashRate.limitImpl(id);
    }
  }
  return { Ratelimit };
});

describe('http rate limiter', () => {
  beforeEach(() => {
    upstashRate.built = [];
    upstashRate.limitImpl = async () => ({
      success: true,
      remaining: 9,
      reset: Date.now() + 60_000,
    });
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://example.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token-value');
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to local limiter when Upstash returns timeout reason', async () => {
    upstashRate.limitImpl = async () => ({
      success: true,
      reason: 'timeout',
      remaining: 999,
      reset: Date.now() + 60_000,
    });
    const { createRateLimiter } = await import('../lib/rateLimiter');
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, prefix: 'test:timeout' });
    expect((await limiter.limit('u1')).success).toBe(true);
    expect((await limiter.limit('u1')).success).toBe(true);
    expect((await limiter.limit('u1')).success).toBe(false);
  });

  it('falls back to local limiter when Redis hangs', async () => {
    upstashRate.limitImpl = () => new Promise(() => {});
    const { createRateLimiter } = await import('../lib/rateLimiter');
    const limiter = createRateLimiter({ limit: 2, windowMs: 60_000, prefix: 'test:hang' });
    // Must not hang; should fall back to local limiter.
    await expect(limiter.limit('u1').then(r => r.success)).resolves.toBe(true);
  }, 2000);
});
