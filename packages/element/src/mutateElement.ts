import type { DriplElement } from '@dripl/common';
import { carryForwardElementCache, invalidateElementCache } from './staticScene';
import { carryForwardShapeCache, clearShapeFromCache } from './shape-cache';

export interface ElementUpdate {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  angle?: number;
  opacity?: number;
  strokeColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  roughness?: number;
  strokeStyle?: string;
  fillStyle?: string;
  groupId?: string;
  fractionalIndex?: string;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  points?: { x: number; y: number }[];
  src?: string;
  [key: string]: unknown;
}

function valuesEqual(a: unknown, b: unknown, key: string): boolean {
  if (a === b) return true;

  if (key === 'points' && Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const aPoint = a[i] as { x?: unknown; y?: unknown } | undefined;
      const bPoint = b[i] as { x?: unknown; y?: unknown } | undefined;
      if (!aPoint || !bPoint || aPoint.x !== bPoint.x || aPoint.y !== bPoint.y) {
        return false;
      }
    }
    return true;
  }

  if (key === 'groupId') {
    return a === b;
  }

  return false;
}

export function mutateElement<T extends DriplElement>(
  element: T,
  updates: ElementUpdate,
  options: { clearUndefined?: boolean } = {}
): T {
  let ignoredUndefined: string[] | undefined;
  let didChange = false;
  let reachesPixels = false;

  for (const key in updates) {
    const value = updates[key];
    if (value === undefined && !options.clearUndefined) {
      (ignoredUndefined ??= []).push(key);
      continue;
    }

    const currentValue = (element as Record<string, unknown>)[key];

    if (valuesEqual(currentValue, value, key)) continue;

    didChange = true;
    if (reachesCachedPixels(key)) reachesPixels = true;
  }

  if (!didChange) {
    return element;
  }

  const updated = {
    ...element,
    ...updates,
    version: (element.version ?? 0) + 1,
    versionNonce: Math.floor(Math.random() * 2_147_483_647),
    updated: Date.now(),
  } as T;
  for (const key of ignoredUndefined ?? []) {
    if (Object.hasOwn(element, key)) (updated as DriplElement)[key] = element[key];
    else delete (updated as DriplElement)[key];
  }

  if (reachesPixels) {
    invalidateElementCache(element.id);
    clearShapeFromCache(element);
  } else {
    carryForwardElementCache(element, updated);
    carryForwardShapeCache(element, updated);
  }

  return updated;
}

const CARRIABLE_KEYS: ReadonlySet<string> = new Set([
  'x',
  'y',
  'fractionalIndex',
  'angle',
  'opacity',
]);

function reachesCachedPixels(key: string): boolean {
  return !CARRIABLE_KEYS.has(key);
}

export function mutateElements<T extends DriplElement>(
  elements: T[],
  updatesMap: Map<string, ElementUpdate>
): T[] {
  if (updatesMap.size === 0) return elements;

  let changed = false;
  const result = elements.map(element => {
    const updates = updatesMap.get(element.id);
    if (!updates) return element;

    const updated = mutateElement(element, updates);
    if (updated !== element) {
      changed = true;
      return updated;
    }
    return element;
  });

  return changed ? result : elements;
}
