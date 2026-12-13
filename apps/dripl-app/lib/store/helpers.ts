import type { DriplElement } from '@dripl/common';
import { generateKeyBetween } from 'fractional-indexing';
import { compareZOrder, repairFractionalIndexes, sortElementsByZIndex } from '@/utils/zIndexUtils';

export const MAX_HISTORY = 100;
export const MAX_HISTORY_BYTES = 10 * 1024 * 1024;

export type DrawingLifecycle = 'idle' | 'drawing';

export interface RemoteUser {
  userId: string;
  userName: string;
  color: string;
  lastSeenAt: number;
}

export interface RemoteCursor {
  x: number;
  y: number;
  userName: string;
  color: string;
  updatedAt: number;
}

export type Theme = 'light' | 'dark' | 'system';

export type ActiveTool =
  | 'select'
  | 'hand'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'arrow'
  | 'line'
  | 'freedraw'
  | 'text'
  | 'image'
  | 'frame'
  | 'embed'
  | 'eraser'
  | 'laser';

export type FillStyle =
  'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
export type StrokeStyle = 'solid' | 'dashed' | 'dotted';

export interface HistoryState {
  past: DriplElement[][];
  future: DriplElement[][];
}

export function cloneElements(elements: readonly DriplElement[]): DriplElement[] {
  return structuredClone(elements) as DriplElement[];
}

export function ensureFractionalIndexes(elements: DriplElement[]): DriplElement[] {
  return repairFractionalIndexes(elements);
}

export function generateFractionalIndexBetween(
  elements: readonly DriplElement[],
  beforeId: string | null,
  afterId: string | null
): string {
  const before = beforeId ? (elements.find(e => e.id === beforeId)?.fractionalIndex ?? null) : null;
  const after = afterId ? (elements.find(e => e.id === afterId)?.fractionalIndex ?? null) : null;
  return generateKeyBetween(before, after);
}

export function generateFractionalIndexAfterAll(elements: readonly DriplElement[]): string {
  const sorted = sortElementsByZIndex(elements as DriplElement[]);
  const last = sorted[sorted.length - 1];
  return generateKeyBetween(last?.fractionalIndex ?? null, null);
}

export function generateFractionalIndexBeforeAll(elements: readonly DriplElement[]): string {
  const sorted = sortElementsByZIndex(elements as DriplElement[]);
  const first = sorted[0];
  return generateKeyBetween(null, first?.fractionalIndex ?? null);
}

export function buildElementsById(elements: readonly DriplElement[]): Map<string, DriplElement> {
  const map = new Map<string, DriplElement>();
  for (const el of elements) {
    map.set(el.id, el);
  }
  return map;
}

export function sortedInsert(elements: DriplElement[], newElement: DriplElement): DriplElement[] {
  let lo = 0;
  let hi = elements.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareZOrder(elements[mid]!, newElement) < 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const result = [...elements];
  result.splice(lo, 0, newElement);
  return result;
}

function estimateSnapshotBytes(snapshot: readonly DriplElement[]): number {
  let bytes = 0;
  for (const element of snapshot) {
    bytes += 250;
    if (Array.isArray(element.points)) bytes += element.points.length * 32;
    if (Array.isArray(element.pressureValues)) {
      bytes += (element.pressureValues as number[]).length * 8;
    }
    if (typeof element.text === 'string') bytes += element.text.length * 2;
  }
  return bytes;
}

function snapshotsEqual(a: readonly DriplElement[], b: readonly DriplElement[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ea = a[i] as DriplElement | undefined;
    const eb = b[i] as DriplElement | undefined;
    if (ea === eb) continue;
    if (!ea || !eb || ea.id !== eb.id) return false;
    const eaMarked =
      ea.version !== undefined || ea.versionNonce !== undefined || ea.updated !== undefined;
    const ebMarked =
      eb.version !== undefined || eb.versionNonce !== undefined || eb.updated !== undefined;
    if (eaMarked && ebMarked) {
      if (
        ea.version !== eb.version ||
        ea.versionNonce !== eb.versionNonce ||
        ea.updated !== eb.updated
      )
        return false;
    } else if (JSON.stringify(ea) !== JSON.stringify(eb)) {
      return false;
    }
  }
  return true;
}

export function pushPast(
  past: readonly DriplElement[][],
  snapshot: readonly DriplElement[]
): DriplElement[][] {
  const last = past[past.length - 1];
  if (last && snapshotsEqual(last, snapshot)) {
    return [...past];
  }

  const next = [...past, cloneElements(snapshot)];

  if (next.length > MAX_HISTORY) {
    return next.slice(next.length - MAX_HISTORY);
  }

  let totalBytes = 0;
  let trimIndex = 0;
  for (let i = 0; i < next.length; i++) {
    const snap = next[i];
    if (snap) {
      totalBytes += estimateSnapshotBytes(snap);
      if (totalBytes > MAX_HISTORY_BYTES) {
        trimIndex = i;
        break;
      }
    }
  }
  if (trimIndex > 0) {
    return next.slice(trimIndex);
  }

  return next;
}

export function withHistoryBeforeMutation(
  history: HistoryState,
  currentElements: readonly DriplElement[]
): HistoryState {
  return {
    past: pushPast(history.past, currentElements),
    future: [],
  };
}

export function commitPresentFromHistory(
  past: readonly DriplElement[][],
  future: readonly DriplElement[][]
) {
  return {
    past: [...past],
    future: [...future],
  };
}
