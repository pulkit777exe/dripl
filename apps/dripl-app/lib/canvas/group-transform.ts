import type { DriplElement, Point } from '@dripl/common';
import { getElementBounds, rotatePoint } from '@dripl/math/intersection';

export interface GroupFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_GROUP_SIZE = 4;

export function unionFrame(elements: readonly DriplElement[]): GroupFrame | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let seen = false;
  for (const element of elements) {
    if (!element || element.isDeleted) continue;
    const bounds = getElementBounds(element);
    seen = true;
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }
  if (!seen) return null;
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export interface GroupResizeOptions {
  shiftKey: boolean;
  altKey: boolean;
}

export function groupResizeMapping(
  snapshot: ReadonlyMap<string, DriplElement>,
  frame: GroupFrame,
  handle: string,
  dx: number,
  dy: number,
  options: GroupResizeOptions
): Map<string, DriplElement> {
  const xSign = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const ySign = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  const fixedX = frame.x + frame.width * (options.altKey || xSign === 0 ? 0.5 : xSign < 0 ? 1 : 0);
  const fixedY = frame.y + frame.height * (options.altKey || ySign === 0 ? 0.5 : ySign < 0 ? 1 : 0);
  const fromCenter = options.altKey ? 2 : 1;
  const scaleX = xSign !== 0 && frame.width > 0;
  const scaleY = ySign !== 0 && frame.height > 0;
  let sx = scaleX ? dimensionScale(frame.width, fromCenter * xSign * dx) : 1;
  let sy = scaleY ? dimensionScale(frame.height, fromCenter * ySign * dy) : 1;

  if (options.shiftKey || containsRotatedElement(snapshot)) {
    const scale = scaleX && scaleY ? Math.max(sx, sy) : scaleX ? sx : sy;
    sx = scale;
    sy = scale;
  }

  const next = new Map<string, DriplElement>();
  const fontScale = (sx + sy) / 2;
  snapshot.forEach((initial, id) => {
    const mapped: DriplElement = {
      ...initial,
      x: fixedX + (initial.x - fixedX) * sx,
      y: fixedY + (initial.y - fixedY) * sy,
      width: initial.width * sx,
      height: initial.height * sy,
    };
    if (initial.type === 'text' && typeof initial.fontSize === 'number') {
      (mapped as DriplElement & { fontSize: number }).fontSize = Math.max(
        1,
        initial.fontSize * fontScale
      );
    }
    if (
      (initial.type === 'arrow' || initial.type === 'line' || initial.type === 'freedraw') &&
      Array.isArray(initial.points)
    ) {
      (mapped as DriplElement & { points: Point[] }).points = initial.points.map(p => ({
        x: p.x * sx,
        y: p.y * sy,
      }));
    }
    next.set(id, mapped);
  });
  return next;
}

function containsRotatedElement(elements: ReadonlyMap<string, DriplElement>): boolean {
  for (const element of elements.values()) {
    if (element.angle) return true;
  }
  return false;
}

function dimensionScale(size: number, delta: number): number {
  return Math.max(Math.min(MIN_GROUP_SIZE, size), size + delta) / size;
}

export function normalizeRotationDelta(delta: number): number {
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta <= -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function groupRotateMapping(
  snapshot: ReadonlyMap<string, DriplElement>,
  center: Point,
  deltaAngle: number
): Map<string, DriplElement> {
  const next = new Map<string, DriplElement>();
  snapshot.forEach((initial, id) => {
    const c0 = { x: initial.x + initial.width / 2, y: initial.y + initial.height / 2 };
    const c1 = rotatePoint(c0, center.x, center.y, deltaAngle);
    next.set(id, {
      ...initial,
      x: c1.x - initial.width / 2,
      y: c1.y - initial.height / 2,
      angle: (initial.angle ?? 0) + deltaAngle,
    });
  });
  return next;
}
