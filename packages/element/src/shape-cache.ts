import type { DriplElement } from '@dripl/common';
import type { Drawable } from './rough-renderer';

interface CacheEntry {
  shape: Drawable | Drawable[];
  version: number;
  theme: 'light' | 'dark';
}

export const DEFAULT_CACHE_THEME = 'dark' as const;

const shapeCache = new WeakMap<DriplElement, CacheEntry>();

export function getShapeFromCache(
  element: DriplElement,
  theme: 'light' | 'dark' = DEFAULT_CACHE_THEME
): Drawable | Drawable[] | undefined {
  const entry = shapeCache.get(element);
  if (!entry) return undefined;
  const version = element.version ?? 0;
  if (entry.version !== version || entry.theme !== theme) {
    shapeCache.delete(element);
    return undefined;
  }
  return entry.shape;
}

export function setShapeInCache(
  element: DriplElement,
  shape: Drawable | Drawable[],
  theme: 'light' | 'dark' = DEFAULT_CACHE_THEME
): void {
  const version = element.version ?? 0;
  shapeCache.set(element, { shape, version, theme });
}

export function clearShapeFromCache(element: DriplElement): void {
  shapeCache.delete(element);
}

export function carryForwardShapeCache(previous: DriplElement, next: DriplElement): void {
  const entry = shapeCache.get(previous);
  if (!entry) return;
  shapeCache.delete(previous);
  shapeCache.set(next, { ...entry, version: next.version ?? 0 });
}
