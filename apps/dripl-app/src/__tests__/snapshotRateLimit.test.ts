import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { state } = vi.hoisted(() => ({
  state: {
    constructionFails: false,
  },
}));

const limitMock = vi.fn();

vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {
      return {};
    }

    constructor() {
      if (state.constructionFails) throw new Error('redis is misconfigured');
    }

    limit = limitMock;
  },
}));

vi.mock('@upstash/redis', () => ({ Redis: class {} }));

const UPSTASH_URL = 'https://redis.example.test';
const UPSTASH_TOKEN = 'redis-token';

const LOCAL_BUDGET = 30;

function snapshotRequest(headers?: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost:3000/api/canvas/snapshots', {
    method: 'GET',
    headers: headers ?? {},
  });
}

function forwarded(ip: string): Record<string, string> {
  return { 'x-forwarded-for': ip };
}

describe('snapshot rate limiter', () => {
  let limiter: typeof import('@/app/api/canvas/snapshots/_lib/snapshotRateLimit');

  beforeEach(async () => {
    vi.clearAllMocks();
    limitMock.mockReset();
    state.constructionFails = false;
    vi.resetModules();
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    limitMock.mockResolvedValue({ success: true, reset: Date.now() + 60_000 });
    limiter = await import('@/app/api/canvas/snapshots/_lib/snapshotRateLimit');
    limiter.clearSnapshotRateLimitState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('refuses the 31st request in a window and admits the caller again after it resets', async () => {
    const results: boolean[] = [];
    for (let i = 0; i < LOCAL_BUDGET; i += 1) {
      results.push(await limiter.allowSnapshotRequest(snapshotRequest()));
    }

    expect(results.every(Boolean)).toBe(true);
    expect(await limiter.allowSnapshotRequest(snapshotRequest())).toBe(false);

    vi.setSystemTime(new Date('2026-01-01T00:01:00.001Z'));
    expect(await limiter.allowSnapshotRequest(snapshotRequest())).toBe(true);
  });

  it('does not carry a spent count into the next window', async () => {
    for (let i = 0; i < LOCAL_BUDGET + 1; i += 1) {
      await limiter.allowSnapshotRequest(snapshotRequest());
    }

    vi.setSystemTime(new Date('2026-01-01T00:01:00.001Z'));
    const secondWindow: boolean[] = [];
    for (let i = 0; i < LOCAL_BUDGET; i += 1) {
      secondWindow.push(await limiter.allowSnapshotRequest(snapshotRequest()));
    }

    expect(secondWindow.filter(Boolean)).toHaveLength(LOCAL_BUDGET);
  });

  it('ignores a spoofed forwarded IP unless the deployment trusts its proxy', async () => {
    for (let i = 0; i < LOCAL_BUDGET; i += 1) {
      expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded('198.51.100.1')))).toBe(
        true
      );
    }

    const spoofed = await limiter.allowSnapshotRequest(
      snapshotRequest({ 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' })
    );

    expect(spoofed).toBe(false);
  });

  it('gives independent buckets per forwarded IP behind a trusted proxy', async () => {
    vi.stubEnv('TRUST_PROXY', 'true');

    for (let i = 0; i < LOCAL_BUDGET; i += 1) {
      await limiter.allowSnapshotRequest(snapshotRequest(forwarded('198.51.100.1')));
    }
    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded('198.51.100.1')))).toBe(
      false
    );

    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded('198.51.100.2')))).toBe(
      true
    );
  });

  it('resolves the first forwarded hop, then x-real-ip, then a single anonymous bucket', async () => {
    vi.stubEnv('TRUST_PROXY', 'true');

    for (let i = 0; i < LOCAL_BUDGET; i += 1) {
      await limiter.allowSnapshotRequest(snapshotRequest({ 'x-real-ip': '198.51.100.5' }));
    }
    expect(
      await limiter.allowSnapshotRequest(snapshotRequest({ 'x-real-ip': '198.51.100.5' }))
    ).toBe(false);

    expect(
      await limiter.allowSnapshotRequest(
        snapshotRequest({ 'x-forwarded-for': ' , 203.0.113.1', 'x-real-ip': '198.51.100.5' })
      )
    ).toBe(false);

    expect(await limiter.allowSnapshotRequest(snapshotRequest())).toBe(true);
  });

  it('lets the shared limiter answer without consulting the local window', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH_URL);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', UPSTASH_TOKEN);

    const results: boolean[] = [];
    for (let i = 0; i < LOCAL_BUDGET + 10; i += 1) {
      results.push(await limiter.allowSnapshotRequest(snapshotRequest()));
    }

    expect(limitMock).toHaveBeenCalledTimes(LOCAL_BUDGET + 10);
    expect(limitMock).toHaveBeenCalledWith('snapshot:anonymous');
    expect(results.every(Boolean)).toBe(true);
  });

  it('propagates a refusal from the shared limiter instead of falling back', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH_URL);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', UPSTASH_TOKEN);
    limitMock.mockResolvedValue({ success: false, reset: Date.now() + 60_000 });

    expect(await limiter.allowSnapshotRequest(snapshotRequest())).toBe(false);
  });

  it('falls back to the local window when the shared limiter throws', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH_URL);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', UPSTASH_TOKEN);
    limitMock.mockRejectedValue(new Error('redis unreachable'));

    const results: boolean[] = [];
    for (let i = 0; i < LOCAL_BUDGET + 1; i += 1) {
      results.push(await limiter.allowSnapshotRequest(snapshotRequest()));
    }

    expect(limitMock).toHaveBeenCalledTimes(LOCAL_BUDGET + 1);
    expect(results.filter(Boolean)).toHaveLength(LOCAL_BUDGET);
  });

  it('falls back to the local window when the shared limiter cannot be constructed', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', UPSTASH_URL);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', UPSTASH_TOKEN);
    state.constructionFails = true;

    const results: boolean[] = [];
    for (let i = 0; i < LOCAL_BUDGET + 1; i += 1) {
      results.push(await limiter.allowSnapshotRequest(snapshotRequest()));
    }

    expect(limitMock).not.toHaveBeenCalled();
    expect(results.filter(Boolean)).toHaveLength(LOCAL_BUDGET);
  });

  it('evicts the oldest key rather than growing past 10 000 distinct keys', async () => {
    vi.stubEnv('TRUST_PROXY', 'true');
    const OLDEST = '198.51.100.1';
    const NEWER = '198.51.100.2';

    for (const key of [OLDEST, NEWER]) {
      for (let i = 0; i < LOCAL_BUDGET; i += 1) {
        expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(key)))).toBe(true);
      }
    }
    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(OLDEST)))).toBe(false);
    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(NEWER)))).toBe(false);

    for (let i = 0; i < 9_998; i += 1) {
      expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(`10.0.1.${i}`)))).toBe(
        true
      );
    }

    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded('10.0.2.1')))).toBe(true);

    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(NEWER)))).toBe(false);
    expect(await limiter.allowSnapshotRequest(snapshotRequest(forwarded(OLDEST)))).toBe(true);
  });
});
