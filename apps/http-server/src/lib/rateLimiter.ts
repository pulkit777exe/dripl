import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

export interface RateLimitResult {
  success: boolean;
  remaining: number;
  resetAt: number;
}

export interface RateLimiter {
  limit(identifier: string): Promise<RateLimitResult>;
}

interface MemoryWindow {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  limit: number;
  windowMs: number;
  prefix: string;
}): RateLimiter {
  const memory = new Map<string, MemoryWindow>();
  let distributed: Ratelimit | null = null;

  const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (redisUrl && redisToken) {
    try {
      distributed = new Ratelimit({
        redis: new Redis({
          url: redisUrl,
          token: redisToken,
          retry: { retries: 1, backoff: () => 100 },
        }),
        limiter: Ratelimit.slidingWindow(options.limit, `${Math.ceil(options.windowMs / 1000)} s`),
        prefix: options.prefix,
      });
    } catch {
      distributed = null;
    }
  }

  const checkMemory = (identifier: string): RateLimitResult => {
    const now = Date.now();
    const current = memory.get(identifier);
    if (!current || current.resetAt <= now) {
      memory.set(identifier, { count: 1, resetAt: now + options.windowMs });
      return {
        success: true,
        remaining: Math.max(0, options.limit - 1),
        resetAt: now + options.windowMs,
      };
    }

    if (current.count >= options.limit) {
      return { success: false, remaining: 0, resetAt: current.resetAt };
    }

    current.count += 1;
    return {
      success: true,
      remaining: Math.max(0, options.limit - current.count),
      resetAt: current.resetAt,
    };
  };

  return {
    async limit(identifier: string): Promise<RateLimitResult> {
      if (distributed) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const result = await Promise.race([
            distributed.limit(identifier),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('rate_limit_timeout')), 100);
            }),
          ]);
          if ((result as { reason?: unknown }).reason === 'timeout') {
            throw new Error('rate_limit_timeout');
          }
          return {
            success: result.success,
            remaining: result.remaining,
            resetAt: result.reset,
          };
        } catch {
          /* fall through to local limiter */
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      if (memory.size > 10_000) {
        for (const [key, window] of memory) {
          if (window.resetAt <= now()) {
            memory.delete(key);
          } else {
            break; // insertion order; remaining windows are newer
          }
        }
        while (memory.size >= 10_000) {
          const oldest = memory.keys().next().value;
          if (oldest === undefined) break;
          memory.delete(oldest);
        }
      }
      return checkMemory(identifier);
    },
  };
}

function now(): number {
  return Date.now();
}
