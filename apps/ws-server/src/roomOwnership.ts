import { randomUUID } from 'node:crypto';
import {
  acquireRoomLease,
  isRedisAvailable,
  renewRoomLease,
  releaseRoomLease,
  type LeaseAcquireResult,
} from './redis';
import { logger } from './logger';

export const ROOM_OWNERSHIP_KEY_PREFIX = 'dripl:room-owner:';

const DEFAULT_ROOM_LEASE_TTL_MS = 20_000;

const DEFAULT_ROOM_LEASE_RENEW_MS = 5_000;

const MIN_ROOM_LEASE_RENEW_MS = 1_000;

function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    logger.warn({ event: 'room_lease_env_invalid', name, value: raw, fallback });
    return fallback;
  }
  return Math.floor(parsed);
}

export const ROOM_LEASE_TTL_MS = positiveIntFromEnv(
  'WS_ROOM_LEASE_TTL_MS',
  DEFAULT_ROOM_LEASE_TTL_MS
);

export const ROOM_LEASE_RENEW_MS = Math.max(
  MIN_ROOM_LEASE_RENEW_MS,
  positiveIntFromEnv('WS_ROOM_LEASE_RENEW_MS', DEFAULT_ROOM_LEASE_RENEW_MS)
);

export function roomLeaseKey(roomId: string): string {
  return `${ROOM_OWNERSHIP_KEY_PREFIX}${roomId}`;
}

export function isRoomOwnershipDisabled(): boolean {
  return process.env.WS_ROOM_OWNERSHIP === 'off';
}

export type RoomLeaseOutcome = 'owner' | 'foreign' | 'unavailable' | 'disabled';

interface RoomLease {
  roomId: string;
  token: string;
  acquiredAt: number;
  lastRenewedAt: number;
}

const leases = new Map<string, RoomLease>();
let renewTimer: NodeJS.Timeout | null = null;
let ownershipLostHandler: ((roomId: string) => void) | null = null;

export function onRoomOwnershipLost(handler: (roomId: string) => void): void {
  ownershipLostHandler = handler;
}

function ensureRenewSweep(): void {
  if (renewTimer) return;
  renewTimer = setInterval(() => {
    void renewAllLeases();
  }, ROOM_LEASE_RENEW_MS);
  renewTimer.unref();
}

function stopRenewSweepIfIdle(): void {
  if (leases.size > 0 || !renewTimer) return;
  clearInterval(renewTimer);
  renewTimer = null;
}

export async function acquireRoom(roomId: string): Promise<RoomLeaseOutcome> {
  if (isRoomOwnershipDisabled()) return 'disabled';
  if (!isRedisAvailable()) return 'disabled';
  if (leases.has(roomId)) return 'owner';

  const token = randomUUID();
  const result: LeaseAcquireResult = await acquireRoomLease(
    roomLeaseKey(roomId),
    token,
    ROOM_LEASE_TTL_MS
  );
  if (result === 'acquired') {
    const now = Date.now();
    leases.set(roomId, { roomId, token, acquiredAt: now, lastRenewedAt: now });
    ensureRenewSweep();
    logger.info({ event: 'room_ownership_acquired', roomId, ttlMs: ROOM_LEASE_TTL_MS });
    return 'owner';
  }
  if (result === 'held-elsewhere') {
    logger.warn({ event: 'room_ownership_conflict', roomId });
    return 'foreign';
  }
  logger.error({
    event: 'room_ownership_unavailable',
    roomId,
    note: 'serving room without an ownership lease; concurrent instances may diverge',
  });
  return 'unavailable';
}

export function ownsRoom(roomId: string): boolean {
  return leases.has(roomId);
}

export async function renewAllLeases(now = Date.now()): Promise<void> {
  const results = await Promise.all(
    Array.from(leases.values(), async lease => {
      const verdict = await renewRoomLease(
        roomLeaseKey(lease.roomId),
        lease.token,
        ROOM_LEASE_TTL_MS
      );
      return { lease, verdict };
    })
  );
  for (const { lease, verdict } of results) {
    if (verdict === 'renewed') {
      lease.lastRenewedAt = now;
      continue;
    }
    if (verdict === 'lost') {
      loseLease(lease.roomId, 'cas_rejected');
      continue;
    }
    if (now - lease.lastRenewedAt >= ROOM_LEASE_TTL_MS) {
      loseLease(lease.roomId, 'renewal_expired');
    }
  }
}

function loseLease(roomId: string, reason: string): void {
  const lease = leases.get(roomId);
  if (!lease) return;
  leases.delete(roomId);
  logger.error({
    event: 'room_ownership_lost',
    roomId,
    reason,
    heldForMs: Date.now() - lease.acquiredAt,
  });
  stopRenewSweepIfIdle();
  ownershipLostHandler?.(roomId);
}

export async function releaseRoom(roomId: string): Promise<void> {
  const lease = leases.get(roomId);
  if (!lease) return;
  leases.delete(roomId);
  stopRenewSweepIfIdle();
  const result = await releaseRoomLease(roomLeaseKey(roomId), lease.token);
  if (result === 'released') {
    logger.info({ event: 'room_ownership_released', roomId });
  } else if (result === 'not-held') {
    logger.info({ event: 'room_ownership_release_race', roomId });
  }
}

export async function releaseAllRooms(): Promise<void> {
  const roomIds = Array.from(leases.keys());
  await Promise.all(roomIds.map(roomId => releaseRoom(roomId)));
}

export function resetRoomOwnershipForTests(): void {
  if (renewTimer) {
    clearInterval(renewTimer);
    renewTimer = null;
  }
  leases.clear();
  ownershipLostHandler = null;
}
