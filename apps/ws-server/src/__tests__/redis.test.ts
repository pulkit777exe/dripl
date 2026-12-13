import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (payload: never) => void;

const upstash = vi.hoisted(() => ({
  configs: [] as Array<{ url: string; token: string }>,
  setCalls: [] as unknown[][],
  evalCalls: [] as unknown[][],
  publishCalls: [] as unknown[][],
  psubscribes: [] as string[],
  setImpl: (async () => 'OK') as (...args: unknown[]) => Promise<unknown>,
  evalImpl: (async () => 1) as (...args: unknown[]) => Promise<unknown>,
  publishImpl: (async () => 'OK') as (...args: unknown[]) => Promise<unknown>,
  psubscribeImpl: null as null | (() => void),
  subscriber: null as null | {
    emit: (type: string, payload: unknown) => void;
    listenerCount: (type: string) => number;
  },
}));

vi.mock('@upstash/redis', () => {
  class FakeSubscriber {
    private readonly listeners = new Map<string, Listener[]>();

    on(type: string, fn: Listener): this {
      const existing = this.listeners.get(type) ?? [];
      existing.push(fn);
      this.listeners.set(type, existing);
      return this;
    }

    emit(type: string, payload: unknown): void {
      for (const fn of this.listeners.get(type) ?? []) (fn as (p: unknown) => void)(payload);
    }

    listenerCount(type: string): number {
      return this.listeners.get(type)?.length ?? 0;
    }
  }

  class FakeRedis {
    constructor(config: { url: string; token: string }) {
      upstash.configs.push(config);
    }

    async set(...args: unknown[]): Promise<unknown> {
      upstash.setCalls.push(args);
      return upstash.setImpl(...args);
    }

    async eval(...args: unknown[]): Promise<unknown> {
      upstash.evalCalls.push(args);
      return upstash.evalImpl(...args);
    }

    async publish(...args: unknown[]): Promise<unknown> {
      upstash.publishCalls.push(args);
      return upstash.publishImpl(...args);
    }

    psubscribe(...patterns: string[]): FakeSubscriber {
      upstash.psubscribes.push(...patterns);
      upstash.psubscribeImpl?.();
      const sub = new FakeSubscriber();
      upstash.subscriber = sub;
      return sub;
    }
  }

  return { Redis: FakeRedis };
});

type RedisModule = typeof import('../redis');

const URL_ = 'https://example.upstash.io';
const TOKEN_ = 'token-value';

async function loadRedis(): Promise<RedisModule> {
  vi.resetModules();
  return import('../redis');
}

function evalArgs(index: number): { script: string; keys: string[]; argv: string[] } {
  const call = upstash.evalCalls[index];
  if (!call) throw new Error(`eval was not called ${index + 1} time(s)`);
  return {
    script: call[0] as string,
    keys: call[1] as string[],
    argv: call[2] as string[],
  };
}

describe('redis lease primitives', () => {
  let redis: RedisModule;

  beforeEach(() => {
    upstash.configs = [];
    upstash.setCalls = [];
    upstash.evalCalls = [];
    upstash.publishCalls = [];
    upstash.psubscribes = [];
    upstash.setImpl = async () => 'OK';
    upstash.evalImpl = async () => 1;
    upstash.publishImpl = async () => 'OK';
    upstash.psubscribeImpl = null;
    upstash.subscriber = null;
    vi.stubEnv('UPSTASH_REDIS_REST_URL', URL_);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', TOKEN_);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('acquireRoomLease', () => {
    it('claims the key with SET NX so a second instance cannot also claim it', async () => {
      redis = await loadRedis();
      await expect(redis.acquireRoomLease('dripl:room-owner:r1', 'tok', 20_000)).resolves.toBe(
        'acquired'
      );
      expect(upstash.setCalls).toEqual([['dripl:room-owner:r1', 'tok', { nx: true, px: 20_000 }]]);
    });

    it('reports a null NX reply as held-elsewhere, not as a failure', async () => {
      upstash.setImpl = async () => null;
      redis = await loadRedis();
      await expect(redis.acquireRoomLease('dripl:room-owner:r1', 'tok', 20_000)).resolves.toBe(
        'held-elsewhere'
      );
    });

    it('reports unavailable — not held-elsewhere — when Redis is not configured', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
      redis = await loadRedis();
      await expect(redis.acquireRoomLease('k', 'tok', 1)).resolves.toBe('unavailable');
      expect(upstash.setCalls).toEqual([]);
    });

    it('does not treat a half-configured Upstash pair as available', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
      redis = await loadRedis();
      expect(redis.isRedisAvailable()).toBe(false);
      await expect(redis.acquireRoomLease('k', 'tok', 1)).resolves.toBe('unavailable');
    });

    it('reports unavailable when the transport fails', async () => {
      upstash.setImpl = async () => {
        throw new Error('upstash 503');
      };
      redis = await loadRedis();
      await expect(redis.acquireRoomLease('k', 'tok', 1)).resolves.toBe('unavailable');
    });

    it('reuses one client for the process rather than constructing per call', async () => {
      redis = await loadRedis();
      await redis.acquireRoomLease('k', 't', 1);
      await redis.acquireRoomLease('k2', 't', 1);
      await redis.acquireRoomLease('k3', 't', 1);
      expect(upstash.configs).toEqual([{ url: URL_, token: TOKEN_ }]);
    });
  });

  describe('renewRoomLease', () => {
    it('extends the TTL only when the key still holds our token', async () => {
      redis = await loadRedis();
      await expect(redis.renewRoomLease('dripl:room-owner:r1', 'tok', 20_000)).resolves.toBe(
        'renewed'
      );
      const { script, keys, argv } = evalArgs(0);
      expect(keys).toEqual(['dripl:room-owner:r1']);
      expect(script).toContain("redis.call('GET', KEYS[1]) == ARGV[1]");
      expect(script).toContain("redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])");
      expect(argv).toEqual(['tok', 'tok', '20000']);
    });

    it('reports a rejected CAS as lost, which is the signal to quiesce the room', async () => {
      upstash.evalImpl = async () => 0;
      redis = await loadRedis();
      await expect(redis.renewRoomLease('k', 'tok', 20_000)).resolves.toBe('lost');
    });

    it('accepts a Redis integer reply as well as a string', async () => {
      upstash.evalImpl = async () => '1';
      redis = await loadRedis();
      await expect(redis.renewRoomLease('k', 'tok', 1)).resolves.toBe('renewed');
      upstash.evalImpl = async () => '0';
      await expect(redis.renewRoomLease('k', 'tok', 1)).resolves.toBe('lost');
    });

    it('reports unavailable when the transport fails', async () => {
      upstash.evalImpl = async () => {
        throw new Error('timeout');
      };
      redis = await loadRedis();
      await expect(redis.renewRoomLease('k', 'tok', 1)).resolves.toBe('unavailable');
    });

    it('reports unavailable, not lost, when Redis is not configured', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
      redis = await loadRedis();
      await expect(redis.renewRoomLease('k', 'tok', 1)).resolves.toBe('unavailable');
    });
  });

  describe('releaseRoomLease', () => {
    it('deletes the key only when it still holds our token', async () => {
      redis = await loadRedis();
      await expect(redis.releaseRoomLease('dripl:room-owner:r1', 'tok')).resolves.toBe('released');
      const { script, keys, argv } = evalArgs(0);
      expect(keys).toEqual(['dripl:room-owner:r1']);
      expect(argv).toEqual(['tok']);
      expect(script).toContain("redis.call('GET', KEYS[1]) == ARGV[1]");
      expect(script).toContain("redis.call('DEL', KEYS[1])");
    });

    it('reports not-held when a peer already owns the key', async () => {
      upstash.evalImpl = async () => 0;
      redis = await loadRedis();
      await expect(redis.releaseRoomLease('k', 'tok')).resolves.toBe('not-held');
    });

    it('reports unavailable when the transport fails', async () => {
      upstash.evalImpl = async () => {
        throw new Error('boom');
      };
      redis = await loadRedis();
      await expect(redis.releaseRoomLease('k', 'tok')).resolves.toBe('unavailable');
    });

    it('reports unavailable, not released, when Redis is not configured', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
      redis = await loadRedis();
      await expect(redis.releaseRoomLease('k', 'tok')).resolves.toBe('unavailable');
    });
  });

  describe('publishToRoom', () => {
    it('never rejects, even when the client cannot be constructed', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', 'not-a-url');
      redis = await loadRedis();
      await expect(redis.publishToRoom('r1', { type: 'cursor_move' })).resolves.toBeUndefined();
    });

    it('never rejects when the publish itself fails', async () => {
      upstash.publishImpl = async () => {
        throw new Error('upstash 500');
      };
      redis = await loadRedis();
      await expect(redis.publishToRoom('r1', { type: 'cursor_move' })).resolves.toBeUndefined();
    });

    it('stamps the publishing instance id so the echo can be dropped', async () => {
      redis = await loadRedis();
      await redis.publishToRoom('r1', { type: 'cursor_move', x: 1 });
      const call = upstash.publishCalls[0];
      if (!call) throw new Error('publish was never called');
      expect(call[0]).toBe('dripl:room:r1');
      expect(call[1]).toMatchObject({ type: 'cursor_move', x: 1 });
      expect(typeof (call[1] as { instanceId: unknown }).instanceId).toBe('string');
      expect(typeof (call[1] as { timestamp: unknown }).timestamp).toBe('number');
    });

    it('is a no-op with no Redis configured', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
      redis = await loadRedis();
      await redis.publishToRoom('r1', { type: 'cursor_move' });
      expect(upstash.publishCalls).toEqual([]);
    });
  });

  describe('room fan-out subscription', () => {
    async function ownInstanceId(module: RedisModule): Promise<string> {
      await module.publishToRoom('r1', { probe: true });
      const call = upstash.publishCalls.at(-1);
      if (!call) throw new Error('publish was never called');
      return (call[1] as { instanceId: string }).instanceId;
    }

    function dispatch(channel: string, message: unknown): void {
      const sub = upstash.subscriber;
      if (!sub) throw new Error('psubscribe was never called');
      sub.emit('pmessage', { pattern: 'dripl:room:*', channel, message });
    }

    it('subscribes to the namespaced pattern exactly once', async () => {
      redis = await loadRedis();
      redis.subscribeToRoom('r1', vi.fn());
      redis.subscribeToRoom('r2', vi.fn());
      redis.subscribeToRoom('r3', vi.fn());
      expect(upstash.psubscribes).toEqual(['dripl:room:*']);
    });

    it('delivers a peer mutation to that room only', async () => {
      redis = await loadRedis();
      const first = vi.fn();
      const second = vi.fn();
      redis.subscribeToRoom('r1', first);
      redis.subscribeToRoom('r2', second);

      dispatch(
        'dripl:room:r1',
        JSON.stringify({ type: 'cursor_move', instanceId: 'peer-a', x: 5 })
      );

      expect(first).toHaveBeenCalledExactlyOnceWith({
        type: 'cursor_move',
        instanceId: 'peer-a',
        x: 5,
      });
      expect(second).not.toHaveBeenCalled();
    });

    it('drops our own published message instead of echoing it', async () => {
      redis = await loadRedis();
      const handler = vi.fn();
      redis.subscribeToRoom('r1', handler);
      const instanceId = await ownInstanceId(redis);

      dispatch('dripl:room:r1', JSON.stringify({ type: 'scene-delta', instanceId, added: [] }));

      expect(handler).not.toHaveBeenCalled();
    });

    it('survives an unparseable payload rather than throwing inside the listener', async () => {
      redis = await loadRedis();
      const handler = vi.fn();
      redis.subscribeToRoom('r1', handler);

      expect(() => dispatch('dripl:room:r1', '{not json')).not.toThrow();
      dispatch('dripl:room:r1', JSON.stringify({ type: 'cursor_move', instanceId: 'peer' }));
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('ignores a channel with no registered handler', async () => {
      redis = await loadRedis();
      redis.subscribeToRoom('r1', vi.fn());
      expect(() => dispatch('dripl:room:not-mine', { type: 'cursor_move' })).not.toThrow();
    });

    it('accepts an already-parsed object payload as well as a JSON string', async () => {
      redis = await loadRedis();
      const handler = vi.fn();
      redis.subscribeToRoom('r1', handler);
      dispatch('dripl:room:r1', { type: 'cursor_move', instanceId: 'peer', x: 1 });
      expect(handler).toHaveBeenCalledWith({ type: 'cursor_move', instanceId: 'peer', x: 1 });
    });

    it('stops delivering to a room it unsubscribed from', async () => {
      redis = await loadRedis();
      const handler = vi.fn();
      redis.subscribeToRoom('r1', handler);
      redis.unsubscribeFromRoom('r1');
      dispatch('dripl:room:r1', JSON.stringify({ type: 'scene-delta', instanceId: 'peer' }));
      expect(handler).not.toHaveBeenCalled();
    });

    it('registers no subscription when Redis is not configured', async () => {
      vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
      redis = await loadRedis();
      redis.subscribeToRoom('r1', vi.fn());
      expect(upstash.psubscribes).toEqual([]);
      expect(redis.isRedisAvailable()).toBe(false);
    });

    it('leaves the subscription retryable when constructing it throws', async () => {
      upstash.psubscribeImpl = () => {
        throw new Error('subscription construction failed');
      };
      redis = await loadRedis();
      expect(() => redis.subscribeToRoom('r1', vi.fn())).not.toThrow();
      upstash.psubscribeImpl = null;
      redis.subscribeToRoom('r1', vi.fn());
      expect(upstash.psubscribes).toEqual(['dripl:room:*', 'dripl:room:*']);
    });

    it('keeps listening for later messages after a subscriber error event', async () => {
      redis = await loadRedis();
      const handler = vi.fn();
      redis.subscribeToRoom('r1', handler);
      const sub = upstash.subscriber;
      if (!sub) throw new Error('psubscribe was never called');
      expect(sub.listenerCount('error')).toBeGreaterThan(0);
      sub.emit('error', new Error('stream reset'));
      dispatch('dripl:room:r1', JSON.stringify({ type: 'cursor_move', instanceId: 'peer' }));
      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});
