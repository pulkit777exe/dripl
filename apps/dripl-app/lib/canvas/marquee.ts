import type { DriplElement, Point } from '@dripl/common';
import { elementIntersectsRect, getElementBounds } from '@dripl/math/intersection';

export interface MarqueeRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export type MarqueeMode = 'intersecting' | 'contained';

export function normalizeMarquee(start: Point, end: Point): MarqueeRect {
  return {
    minX: Math.min(start.x, end.x),
    minY: Math.min(start.y, end.y),
    maxX: Math.max(start.x, end.x),
    maxY: Math.max(start.y, end.y),
  };
}

function contains(
  rect: MarqueeRect,
  bounds: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    bounds.x >= rect.minX &&
    bounds.y >= rect.minY &&
    bounds.x + bounds.width <= rect.maxX &&
    bounds.y + bounds.height <= rect.maxY
  );
}

export function matchMarqueeElements(
  elements: Iterable<DriplElement>,
  rect: MarqueeRect,
  mode: MarqueeMode,
  candidateIds?: ReadonlySet<string> | null
): Set<string> {
  const hitIds = new Set<string>();
  const rectBounds = {
    x: rect.minX,
    y: rect.minY,
    width: rect.maxX - rect.minX,
    height: rect.maxY - rect.minY,
  };
  for (const element of elements) {
    if (element.isDeleted) continue;
    if (candidateIds && !candidateIds.has(element.id)) continue;
    const hit =
      mode === 'contained'
        ? contains(rect, getElementBounds(element))
        : elementIntersectsRect(element, rectBounds);
    if (hit) hitIds.add(element.id);
  }
  return hitIds;
}
