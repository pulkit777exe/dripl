import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dbMock = vi.hoisted(() => ({
  file: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
  canvasRoom: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock }));

import { getOrCreateRoom, loadRoomElements, parseStoredElements, rooms } from '../rooms';
import { applyRemoteSceneMessage } from '../sceneCommit';
import type { DriplElement } from '@dripl/common';

describe('stored element normalization', () => {
  beforeEach(() => {
    rooms.clear();
    vi.clearAllMocks();
  });

  it('passes non-object entries straight to the schema, which drops them', () => {
    const elements = parseStoredElements(
      JSON.stringify([
        null,
        7,
        'text',
        true,
        [],
        { id: 'real', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 },
      ])
    );
    expect(elements.map(element => element.id)).toEqual(['real']);
  });

  it('drops an element whose type is missing rather than coercing it', () => {
    const elements = parseStoredElements(
      JSON.stringify([
        { id: 'typeless', x: 0, y: 0, width: 10, height: 10 },
        { id: 'typed', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 },
      ])
    );
    expect(elements.map(element => element.id)).toEqual(['typed']);
  });

  it('reads a stored content of the wrong JSON type as no envelope at all', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: JSON.stringify([{ id: 'a', type: 'rectangle' }]),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const room = getOrCreateRoom('meta-array');
    await loadRoomElements('meta-array');
    expect(room.storedMetadata).toEqual({});
  });

  it('reads nullish stored content as no envelope', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: null,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    const room = getOrCreateRoom('meta-null');
    await expect(loadRoomElements('meta-null')).resolves.toBeInstanceOf(Map);
    expect(room.storedMetadata).toEqual({});
  });
});

describe('remote delete arm', () => {
  beforeEach(() => {
    rooms.clear();
    vi.clearAllMocks();
  });

  it('records a tombstone for a remote delete and marks the room', () => {
    const room = getOrCreateRoom('remote-delete');
    room.elements.set('x', {
      id: 'x',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      version: 4,
      versionNonce: 4,
    } as unknown as DriplElement);

    expect(applyRemoteSceneMessage(room, { type: 'delete_element', elementId: 'x' }).changed).toBe(
      true
    );
    expect(room.elements.has('x')).toBe(false);
    expect(room.tombstones.get('x')?.version).toBe(5);
    expect(room.dirty).toBe(true);
  });
});

describe('the local bucket cap', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('evicts the oldest identities once the map is at its bound', { timeout: 20_000 }, async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.resetModules();
    const limiter = await import('../rateLimiter');

    // Exercise the production capacity, including the insertion that crosses it.
    for (let i = 0; i <= 10_000; i++) {
      const socket = {} as never;
      limiter.setRateLimitIdentity(socket, `id-${i}`);
      await limiter.checkRateLimit(socket);
      limiter.removeRateLimitIdentity(socket);
    }

    const newest = {} as never;
    limiter.setRateLimitIdentity(newest, 'id-10000');
    for (let i = 1; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(newest)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(newest)).resolves.toBe(false);

    const evicted = {} as never;
    limiter.setRateLimitIdentity(evicted, 'id-0');
    let admitted = 0;
    while (admitted <= limiter.RATE_LIMIT_MAX_MESSAGES) {
      if (await limiter.checkRateLimit(evicted)) admitted += 1;
      else break;
    }
    expect(admitted).toBe(limiter.RATE_LIMIT_MAX_MESSAGES);

    const after = {} as never;
    limiter.setRateLimitIdentity(after, 'id-after');
    await expect(limiter.checkRateLimit(after)).resolves.toBe(true);
  });
});

describe('the limiter falling back when Redis cannot be constructed', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('falls back to the local bucket when the Redis URL is malformed', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'not-a-url');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'a-token');
    vi.resetModules();
    const limiter = await import('../rateLimiter');

    const socket = {} as never;
    limiter.setRateLimitIdentity(socket, 'malformed-redis-user');
    for (let i = 0; i < limiter.RATE_LIMIT_MAX_MESSAGES; i++) {
      await expect(limiter.checkRateLimit(socket)).resolves.toBe(true);
    }
    await expect(limiter.checkRateLimit(socket)).resolves.toBe(false);
  });
});

describe('the renewal sweep timer', () => {
  const acquireRoomLease = vi.fn(async () => 'acquired' as const);
  const renewRoomLease = vi.fn(async (): Promise<'renewed' | 'lost'> => 'renewed');
  const releaseRoomLease = vi.fn(async () => 'released' as const);

  beforeEach(() => {
    vi.resetModules();
    acquireRoomLease.mockClear();
    renewRoomLease.mockClear();
    releaseRoomLease.mockClear();
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.stubEnv('WS_ROOM_OWNERSHIP', 'on');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  async function loadOwnership(): Promise<typeof import('../roomOwnership')> {
    vi.doMock('../redis', () => ({
      acquireRoomLease,
      renewRoomLease,
      releaseRoomLease,
      isRedisAvailable: () => true,
    }));
    return import('../roomOwnership');
  }

  it('renews on a timer, not only when something else calls it', async () => {
    vi.useFakeTimers();
    const ownership = await loadOwnership();
    await ownership.acquireRoom('swept-room');
    expect(renewRoomLease).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(ownership.ROOM_LEASE_RENEW_MS);
    expect(renewRoomLease).toHaveBeenCalledWith(
      'dripl:room-owner:swept-room',
      expect.any(String),
      ownership.ROOM_LEASE_TTL_MS
    );
    expect(ownership.ownsRoom('swept-room')).toBe(true);

    ownership.resetRoomOwnershipForTests();
  });

  it('stops the sweep once the last room is released', async () => {
    vi.useFakeTimers();
    const ownership = await loadOwnership();
    await ownership.acquireRoom('first-room');
    await ownership.acquireRoom('second-room');
    await ownership.releaseRoom('first-room');
    await vi.advanceTimersByTimeAsync(ownership.ROOM_LEASE_RENEW_MS);
    expect(renewRoomLease).toHaveBeenCalledTimes(1);

    renewRoomLease.mockClear();
    await ownership.releaseRoom('second-room');
    await vi.advanceTimersByTimeAsync(ownership.ROOM_LEASE_RENEW_MS * 3);

    expect(renewRoomLease).not.toHaveBeenCalled();
    ownership.resetRoomOwnershipForTests();
  });

  it('quiesces the room when the timer is the thing that notices the loss', async () => {
    vi.useFakeTimers();
    const ownership = await loadOwnership();
    const lost = vi.fn();
    ownership.onRoomOwnershipLost(lost);
    await ownership.acquireRoom('lost-by-timer');

    renewRoomLease.mockResolvedValueOnce('lost');
    await vi.advanceTimersByTimeAsync(ownership.ROOM_LEASE_RENEW_MS);

    expect(lost).toHaveBeenCalledExactlyOnceWith('lost-by-timer');
    expect(ownership.ownsRoom('lost-by-timer')).toBe(false);

    ownership.resetRoomOwnershipForTests();
  });

  it('tolerates a renewal for a lease released while the sweep was in flight', async () => {
    const ownership = await loadOwnership();
    const lost = vi.fn();
    ownership.onRoomOwnershipLost(lost);
    await ownership.acquireRoom('raced');
    await ownership.releaseRoom('raced');

    await expect(ownership.renewAllLeases()).resolves.toBeUndefined();
    expect(lost).not.toHaveBeenCalled();

    ownership.resetRoomOwnershipForTests();
  });
});
