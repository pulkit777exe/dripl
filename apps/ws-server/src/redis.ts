import { randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';
import { logger } from './logger';

let redis: Redis | null = null;

const INSTANCE_ID = randomUUID();
const roomHandlers = new Map<string, (message: unknown) => void>();
let initialized = false;

function getRedis(): Redis | null {
  if (redis) return redis;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return null;
  }
  redis = new Redis({ url, token });
  return redis;
}

function initSubscription(): void {
  if (initialized) return;
  const client = getRedis();
  if (!client) return;
  initialized = true;

  try {
    const sub = client.psubscribe('dripl:room:*');
    sub.on('error', error => {
      logger.error({
        event: 'redis_subscription_error',
        error: error instanceof Error ? error.message : String(error),
      });
    });
    sub.on('pmessage', (data: { pattern: string; channel: string; message: unknown }) => {
      try {
        const roomId = String(data.channel).replace('dripl:room:', '');
        const payload = typeof data.message === 'string' ? JSON.parse(data.message) : data.message;
        if (payload.instanceId === INSTANCE_ID) return;
        const handler = roomHandlers.get(roomId);
        if (handler) handler(payload);
      } catch (err) {
        logger.error({
          event: 'redis_message_parse_error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });
    logger.info({ event: 'redis_pattern_subscribed', pattern: 'dripl:room:*' });
  } catch (err) {
    initialized = false;
    logger.error({
      event: 'redis_subscribe_failed',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function subscribeToRoom(roomId: string, handler: (message: unknown) => void): void {
  initSubscription();
  roomHandlers.set(roomId, handler);
}

const LEASE_RENEW_LUA = `if redis.call('GET', KEYS[1]) == ARGV[1] then
  redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
  return 1
end
return 0`;

const LEASE_RELEASE_LUA = `if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

export type LeaseAcquireResult = 'acquired' | 'held-elsewhere' | 'unavailable';
export type LeaseRenewResult = 'renewed' | 'lost' | 'unavailable';
export type LeaseReleaseResult = 'released' | 'not-held' | 'unavailable';

export async function acquireRoomLease(
  key: string,
  token: string,
  ttlMs: number
): Promise<LeaseAcquireResult> {
  try {
    const client = getRedis();
    if (!client) return 'unavailable';
    const result = await client.set(key, token, { nx: true, px: ttlMs });
    return result === null ? 'held-elsewhere' : 'acquired';
  } catch (err) {
    logger.error({
      event: 'redis_lease_acquire_failed',
      key,
      error: err instanceof Error ? err.message : String(err),
    });
    return 'unavailable';
  }
}

export async function renewRoomLease(
  key: string,
  token: string,
  ttlMs: number
): Promise<LeaseRenewResult> {
  try {
    const client = getRedis();
    if (!client) return 'unavailable';
    const result = await client.eval<[string, string, string], number>(
      LEASE_RENEW_LUA,
      [key],
      [token, token, String(ttlMs)]
    );
    return Number(result) === 1 ? 'renewed' : 'lost';
  } catch (err) {
    logger.error({
      event: 'redis_lease_renew_failed',
      key,
      error: err instanceof Error ? err.message : String(err),
    });
    return 'unavailable';
  }
}

export async function releaseRoomLease(key: string, token: string): Promise<LeaseReleaseResult> {
  try {
    const client = getRedis();
    if (!client) return 'unavailable';
    const result = await client.eval<[string], number>(LEASE_RELEASE_LUA, [key], [token]);
    return Number(result) === 1 ? 'released' : 'not-held';
  } catch (err) {
    logger.error({
      event: 'redis_lease_release_failed',
      key,
      error: err instanceof Error ? err.message : String(err),
    });
    return 'unavailable';
  }
}

export function unsubscribeFromRoom(roomId: string): void {
  roomHandlers.delete(roomId);
}

export async function publishToRoom(roomId: string, payload: object): Promise<void> {
  try {
    const client = getRedis();
    if (!client) return;
    await client.publish(`dripl:room:${roomId}`, {
      ...payload,
      instanceId: INSTANCE_ID,
      timestamp: Date.now(),
    });
  } catch (err) {
    logger.error({
      event: 'redis_publish_failed',
      roomId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function isRedisAvailable(): boolean {
  return getRedis() !== null;
}
