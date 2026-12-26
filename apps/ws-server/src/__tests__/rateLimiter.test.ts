import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';

const upstashRedis = vi.hoisted(() => ({ constructed: [] as unknown[] }));

const upstashRate = vi.hoisted(() => ({
  built: [] as unknown[],
  limitCalls: [] as string[],
  limitImpl: (async (id: string) => ({ success: true, limit: id })) as (
    id: string
  ) => Promise<{ success: boolean }>,
  slidingWindow: vi.fn((max: number, window: string) => ({ max, window })),
  Ratelimit: null as unknown,
}));

vi.mock('@upstash/redis', () => {
  class Redis {
    constructor(config: unknown) {
      upstashRedis.constructed.push(config);
    }
  }
  return { Redis };
});

vi.mock('@upstash/ratelimit', () => {
  class Ratelimit {
    constructor(config: unknown) {
      upstashRate.built.push(config);
    }

    static slidingWindow(max: number, window: string) {
      return upstashRate.slidingWindow(max, window);
    }

    async limit(id: string) {
      upstashRate.limitCalls.push(id);
      return upstashRate.limitImpl(id);
    }
  }
  upstashRate.Ratelimit = Ratelimit;
  return { Ratelimit };
});

type LimiterModule = typeof import('../rateLimiter');

function ws(): WebSocket {
  return { readyState: 1 } as unknown as WebSocket;
}

async function loadLimiter(): Promise<LimiterModule> {
  vi.resetModules();
  return import('../rateLimiter');
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
}

describe('local token bucket (no Upstash configured)', () => {
  let limiter: LimiterModule;

  beforeEach(async () => {
    upstashRedis.constructed = [];
    upstashRate.built = [];
    upstashRate.limitCalls = [];
    upstashRate.limitImpl = async () => ({ success: true });
    upstashRate.slidingWindow.mockClear();
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    limiter = await loadLimiter();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('does not build a Redis limiter when the pair is unconfigured', () => {
    expect(upstashRate.built).toEqual([]);
  });

  it('admits the full window and then refuses', async () => {
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-window');
    for (let i = 1; i <= limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
  });

  it('refills once the window has passed', async () => {
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-refill');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await limiter.checkRateLimit(socket);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);

    vi.advanceTimersByTime(limiter.RATE_LIMIT_WINDOW_MS);
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
  });

  it('counts each verified identity separately', async () => {
    const first = ws();
    const second = ws();
    limiter.setRateLimitIdentity(first, 'user-a');
    limiter.setRateLimitIdentity(second, 'user-b');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await limiter.checkRateLimit(first);
    }
    await expect(limiter.checkRateLimit(first)).resolves.toBe(false);
    await expect(limiter.checkRateLimit(second)).resolves.toBe(true);
  });

  it('keys the limit on the ticket principal, not the socket', async () => {
    const tabOne = ws();
    const tabTwo = ws();
    limiter.setRateLimitIdentity(tabOne, 'user-shared');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await limiter.checkRateLimit(tabOne);
    }
    limiter.setRateLimitIdentity(tabTwo, 'user-shared');
    await expect(limiter.checkRateLimit(tabTwo)).resolves.toBe(false);
  });

  it('does not hand a disconnect a fresh budget', async () => {
    const first = ws();
    limiter.setRateLimitIdentity(first, 'user-reconnect');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await limiter.checkRateLimit(first);
    }
    limiter.removeRateLimitIdentity(first);

    const second = ws();
    limiter.setRateLimitIdentity(second, 'user-reconnect');
    await expect(limiter.checkRateLimit(second)).resolves.toBe(false);
  });

  it('falls back to one shared anonymous bucket for a socket with no identity', async () => {
    const socket = ws();
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
  });

  it('drops expired identities instead of accumulating them forever', async () => {
    for (let i = 0; i < 50; i++) {
      const socket = ws();
      limiter.setRateLimitIdentity(socket, `user-${i}`);
      await limiter.checkRateLimit(socket);
    }
    vi.advanceTimersByTime(limiter.RATE_LIMIT_WINDOW_MS);
    const fresh = ws();
    limiter.setRateLimitIdentity(fresh, 'user-after-prune');
    await expect(limiter.checkRateLimit(fresh)).resolves.toBe(true);
  });

  it('stays bounded when identities arrive faster than the window turns', async () => {
    for (let i = 0; i < 10_500; i++) {
      const socket = ws();
      limiter.setRateLimitIdentity(socket, `flood-${i}`);
      await limiter.checkRateLimit(socket);
    }
    const evicted = ws();
    limiter.setRateLimitIdentity(evicted, 'flood-0');
    await expect(limiter.checkRateLimit(evicted)).resolves.toBe(true);
  });
});

describe('Upstash-backed limiter', () => {
  beforeEach(() => {
    upstashRedis.constructed = [];
    upstashRate.built = [];
    upstashRate.limitCalls = [];
    upstashRate.limitImpl = async () => ({ success: true });
    upstashRate.slidingWindow.mockClear();
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://example.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token-value');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds the limiter with the same 30-per-second window as the local bucket', async () => {
    await loadLimiter();
    await settle();
    expect(upstashRate.slidingWindow).toHaveBeenCalledWith(30, '1 s');
    expect(upstashRate.built).toHaveLength(1);
    expect(upstashRedis.constructed).toEqual([
      { url: 'https://example.upstash.io', token: 'token-value' },
    ]);
  });

  it('asks the shared limiter and returns its verdict verbatim', async () => {
    upstashRate.limitImpl = async () => ({ success: false });
    const limiter = await loadLimiter();
    await settle();
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-shared-limit');
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
    expect(upstashRate.limitCalls).toEqual(['user-shared-limit']);
  });

  it('counts a socket with no identity as the same anonymous bucket', async () => {
    const limiter = await loadLimiter();
    await settle();
    await limiter.checkRateLimit(ws());
    expect(upstashRate.limitCalls).toEqual(['anonymous']);
  });

  it('falls back to the local bucket when the shared limiter throws', async () => {
    upstashRate.limitImpl = async () => {
      throw new Error('upstash unreachable');
    };
    const limiter = await loadLimiter();
    await settle();
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-redis-down');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
  });

  it('falls back to the local limiter when Upstash returns timeout reason', async () => {
    upstashRate.limitImpl = async () =>
      ({ success: true, reason: 'timeout' }) as { success: boolean; reason: string };
    const limiter = await loadLimiter();
    await settle();
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-timeout');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
  });

  it('falls back to the local limiter when Redis hangs', async () => {
    upstashRate.limitImpl = () => new Promise(() => {});
    const limiter = await loadLimiter();
    await settle();
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-hang');
    // Must not hang; should fall back to local limiter.
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
  }, 2000);

  it('stays on the local bucket when the Redis configuration is half set', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    const limiter = await loadLimiter();
    await settle();
    expect(upstashRate.built).toEqual([]);
    const socket = ws();
    limiter.setRateLimitIdentity(socket, 'user-half-config');
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    expect(upstashRate.limitCalls).toEqual([]);
  });
});
