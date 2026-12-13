import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '../../lib/rateLimiter';

function withoutRedis(): void {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
}

beforeEach(() => {
  vi.useFakeTimers();
  withoutRedis();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('the exact-limit boundary', () => {
  it('allows exactly `limit` requests in a window and refuses the one after', async () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, prefix: 'test:boundary' });

    const results = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      results.push(await limiter.limit('caller'));
    }

    expect(results.map(result => result.success)).toEqual([true, true, true, false]);
    expect(results.map(result => result.remaining)).toEqual([2, 1, 0, 0]);
    expect(results[3]?.resetAt).toBe(results[0]?.resetAt);
  });

  it('refuses the second request when the limit is one', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, prefix: 'test:single' });

    expect((await limiter.limit('caller')).success).toBe(true);
    expect((await limiter.limit('caller')).success).toBe(false);
  });
});

describe('windows are per identifier and expire', () => {
  it('keeps one caller’s exhaustion from refusing another', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, prefix: 'test:scoped' });

    expect((await limiter.limit('noisy')).success).toBe(true);
    expect((await limiter.limit('noisy')).success).toBe(false);
    expect((await limiter.limit('quiet')).success).toBe(true);
    expect((await limiter.limit('quiet')).success).toBe(false);
  });

  it('starts a fresh window once the previous one has elapsed', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, prefix: 'test:rollover' });

    expect((await limiter.limit('caller')).success).toBe(true);
    expect((await limiter.limit('caller')).success).toBe(false);

    vi.advanceTimersByTime(59_999);
    expect((await limiter.limit('caller')).success).toBe(false);

    vi.advanceTimersByTime(2);
    const afterRollover = await limiter.limit('caller');
    expect(afterRollover.success).toBe(true);
    expect(afterRollover.remaining).toBe(0);
  });

  it('gives a first-time caller a full budget rather than a zeroed one', async () => {
    const limiter = createRateLimiter({ limit: 5, windowMs: 60_000, prefix: 'test:fresh' });

    const result = await limiter.limit('never-seen');

    expect(result).toMatchObject({ success: true, remaining: 4 });
  });
});

describe('the fallback window cannot grow without bound', () => {
  it('evicts old identifiers instead of growing past the bound', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 3_600_000, prefix: 'test:bound' });

    expect((await limiter.limit('first')).success).toBe(true);
    expect((await limiter.limit('first')).success).toBe(false);

    for (let index = 0; index < 10_050; index += 1) {
      await limiter.limit(`filler-${index}`);
    }

    const afterEviction = await limiter.limit('first');
    expect(afterEviction.success).toBe(true);
  });

  it('still refuses a recently-exhausted caller after the bound is applied', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 3_600_000, prefix: 'test:bound:keep' });

    for (let index = 0; index < 10_050; index += 1) {
      await limiter.limit(`filler-${index}`);
    }

    expect((await limiter.limit('recent')).success).toBe(true);
    expect((await limiter.limit('recent')).success).toBe(false);
  });
});

describe('a distributed provider is used only when both variables are present', () => {
  it('falls back to the local window when only one Redis variable is set', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://example.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');

    const first = createRateLimiter({ limit: 1, windowMs: 60_000, prefix: 'test:half' });
    expect((await first.limit('caller')).success).toBe(true);

    const second = createRateLimiter({ limit: 1, windowMs: 60_000, prefix: 'test:half' });
    expect((await second.limit('caller')).success).toBe(true);
  });
});
