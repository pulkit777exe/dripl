import {
  MAX_MESSAGE_BYTES,
  MAX_SCENE_DELTA_RECORDS,
  type DriplElement,
  type MovedElement,
} from '@dripl/common';
import type { SceneDeltaMessage } from './protocol';
import { shouldAcceptElement } from '@dripl/common/reconciliation';

export interface SceneDelta {
  added: DriplElement[];
  updated: DriplElement[];
  deleted: string[];
  moved: MovedElement[];
}

export function isSameVersion(a: DriplElement, b: DriplElement): boolean {
  return (
    typeof a.version === 'number' &&
    typeof b.version === 'number' &&
    typeof a.versionNonce === 'number' &&
    typeof b.versionNonce === 'number' &&
    a.version === b.version &&
    a.versionNonce === b.versionNonce
  );
}

const MOVE_MASKED_KEYS = new Set(['x', 'y', 'version', 'versionNonce', 'updated']);

function contentKey(element: DriplElement): string {
  const record = element as unknown as Record<string, unknown>;
  const content: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (!MOVE_MASKED_KEYS.has(key)) content[key] = record[key];
  }
  return JSON.stringify(content);
}

export function isMoveOnlyUpdate(prev: DriplElement, next: DriplElement): boolean {
  if (next.x === prev.x && next.y === prev.y) return false;
  if (typeof next.version !== 'number' || typeof next.versionNonce !== 'number') return false;
  return contentKey(prev) === contentKey(next);
}
export function computeSceneDelta(prev: DriplElement[], pending: DriplElement[]): SceneDelta {
  const prevMap = new Map(prev.map(el => [el.id, el]));
  const nextMap = new Map(pending.map(el => [el.id, el]));

  const added: DriplElement[] = [];
  const updated: DriplElement[] = [];
  const moved: MovedElement[] = [];

  for (const el of pending) {
    const prevEl = prevMap.get(el.id);
    if (!prevEl) {
      added.push(el);
    } else if (prevEl !== el && !isSameVersion(prevEl, el)) {
      if (isMoveOnlyUpdate(prevEl, el)) {
        moved.push({
          id: el.id,
          x: el.x,
          y: el.y,
          version: el.version as number,
          versionNonce: el.versionNonce as number,
        });
      } else {
        updated.push(el);
      }
    }
  }

  const deleted: string[] = [];
  for (const el of prev) {
    if (!nextMap.has(el.id)) {
      deleted.push(el.id);
    }
  }

  return { added, updated, deleted, moved };
}

export function takeSceneDeltaBatch(
  delta: SceneDelta,
  clientMsgId: string
): { message: SceneDeltaMessage & { clientMsgId: string }; hasMore: boolean } | null {
  const encoder = new TextEncoder();
  let remaining =
    MAX_MESSAGE_BYTES -
    encoder.encode(
      JSON.stringify({
        type: 'scene-delta',
        clientMsgId,
        added: [],
        updated: [],
        deleted: [],
        moved: [],
      })
    ).length;
  let hasMore = false;

  function take<T>(records: T[]): T[] | undefined {
    let length = 0;
    for (const record of records) {
      if (length >= MAX_SCENE_DELTA_RECORDS) break;
      const bytes = encoder.encode(JSON.stringify(record)).length + 1;
      if (bytes > remaining) break;
      remaining -= bytes;
      length += 1;
    }
    hasMore ||= length < records.length;
    return length ? records.slice(0, length) : undefined;
  }

  const added = take(delta.added);
  const updated = take(delta.updated);
  const deleted = take(delta.deleted);
  const moved = take(delta.moved);
  if (!added && !updated && !deleted && !moved) return null;
  return { message: { type: 'scene-delta', clientMsgId, added, updated, deleted, moved }, hasMore };
}

export function rebasePendingScene(
  previous: DriplElement[],
  pending: DriplElement[],
  server: DriplElement[]
): DriplElement[] | null {
  const base = new Map(previous.map(element => [element.id, element]));
  const merged = new Map(server.map(element => [element.id, element]));
  const pendingIds = new Set<string>();
  let changed = false;

  for (const element of pending) {
    pendingIds.add(element.id);
    const before = base.get(element.id);
    if (before && (before === element || isSameVersion(before, element))) continue;
    const current = merged.get(element.id);
    if ((!current && before) || (current && !shouldAcceptElement(element, current))) continue;
    merged.set(element.id, element);
    changed = true;
  }

  for (const [id, before] of base) {
    if (pendingIds.has(id)) continue;
    const current = merged.get(id);
    if (
      !current ||
      !(isSameVersion(before, current) || JSON.stringify(before) === JSON.stringify(current))
    )
      continue;
    merged.delete(id);
    changed = true;
  }

  return changed ? [...merged.values()] : null;
}
