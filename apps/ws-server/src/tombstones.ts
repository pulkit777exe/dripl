import { compareElementFreshness } from '@dripl/common/reconciliation';
import type { RoomState, Tombstone } from './types';

export const TOMBSTONE_TTL_MS = 24 * 60 * 60 * 1000;

function tombstoneMap(room: RoomState): Map<string, Tombstone> {
  return room.tombstones ?? (room.tombstones = new Map());
}

export function getLiveTombstone(
  room: RoomState,
  id: string,
  now = Date.now()
): Tombstone | undefined {
  const tombstone = tombstoneMap(room).get(id);
  if (!tombstone) return undefined;
  if (now - tombstone.deletedAt >= TOMBSTONE_TTL_MS) {
    tombstoneMap(room).delete(id);
    return undefined;
  }
  return tombstone;
}

export function deleteWithTombstone(room: RoomState, id: string, now = Date.now()): boolean {
  const existing = room.elements.get(id);
  if (!room.elements.delete(id)) return false;
  const version = (existing?.version ?? 0) + 1;
  tombstoneMap(room).set(id, {
    id,
    version,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    deletedAt: now,
  });
  return true;
}

export function sweepExpiredTombstones(room: RoomState, now = Date.now()): number {
  let swept = 0;
  for (const [id, tombstone] of tombstoneMap(room)) {
    if (now - tombstone.deletedAt >= TOMBSTONE_TTL_MS) {
      tombstoneMap(room).delete(id);
      swept += 1;
    }
  }
  return swept;
}

export type TombstonedElement = { id: string; version?: number; versionNonce?: number };

export function isSupersededByTombstone(room: RoomState, element: TombstonedElement): boolean {
  const tombstone = getLiveTombstone(room, element.id);
  if (!tombstone) return false;
  if (compareElementFreshness(element, tombstone) <= 0) return true;
  tombstoneMap(room).delete(element.id);
  return false;
}
