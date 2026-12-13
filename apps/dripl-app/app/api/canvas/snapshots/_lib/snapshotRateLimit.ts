import type { NextRequest } from 'next/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const MAX_REQUESTS_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
const MAX_LOCAL_WINDOWS = 10_000;

interface LocalWindow {
  count: number;
  resetAt: number;
}

const localWindows = new Map<string, LocalWindow>();
let distributedLimiter: Ratelimit | null | undefined;

function requestKey(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');
  return process.env.TRUST_PROXY === 'true'
    ? forwarded?.split(',')[0]?.trim() || realIp || 'anonymous'
    : 'anonymous';
}

function getDistributedLimiter(): Ratelimit | null {
  if (distributedLimiter !== undefined) return distributedLimiter;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    distributedLimiter = null;
    return null;
  }

  try {
    distributedLimiter = new Ratelimit({
      redis: new Redis({ url, token }),
      limiter: Ratelimit.slidingWindow(MAX_REQUESTS_PER_MINUTE, '60 s'),
      prefix: 'dripl:snapshot:ratelimit:v1',
    });
  } catch {
    distributedLimiter = null;
  }
  return distributedLimiter;
}

function allowLocally(key: string): boolean {
  const now = Date.now();
  const current = localWindows.get(key);
  if (!current || current.resetAt <= now) {
    if (localWindows.size >= MAX_LOCAL_WINDOWS) {
      for (const [candidate, window] of localWindows) {
        if (window.resetAt <= now) localWindows.delete(candidate);
      }
      while (localWindows.size >= MAX_LOCAL_WINDOWS) {
        const oldest = localWindows.keys().next().value;
        if (oldest === undefined) break;
        localWindows.delete(oldest);
      }
    }
    localWindows.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }

  if (current.count >= MAX_REQUESTS_PER_MINUTE) return false;
  current.count += 1;
  return true;
}

export async function allowSnapshotRequest(request: NextRequest): Promise<boolean> {
  const key = requestKey(request);
  const limiter = getDistributedLimiter();
  if (limiter) {
    try {
      const result = await limiter.limit(`snapshot:${key}`);
      return result.success;
    } catch {
      /* fall through to local */
    }
  }
  return allowLocally(key);
}

export function clearSnapshotRateLimitState(): void {
  localWindows.clear();
  distributedLimiter = undefined;
}
