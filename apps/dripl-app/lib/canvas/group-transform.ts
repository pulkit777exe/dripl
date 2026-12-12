import type { DriplElement, Point } from '@dripl/common';
import { getElementBounds, rotatePoint } from '@dripl/math/intersection';

/**
 * Multi-selection transform geometry — pure helpers for the group resize and
 * group rotate gestures.
 *
 * Single-element gestures live in `resize-geometry.ts` / `rotation.ts`; those
 * map one handle delta onto one element frame. A group gesture instead scales
 * (or rotates) every selected element about a shared fixed point derived from
 * the group's union frame, so the selection moves as one rigid sheet like in
 * Excalidraw. The pointer-event hook owns store writes; everything closed-form
 * lives here, unit-tested.
 */

export interface GroupFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_GROUP_SIZE = 4;

/** Axis-aligned union of the members' (rotation-aware) bounds. */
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

/**
 * Map every snapshot member through a group resize about the fixed point.
 *
 * The fixed point is the corner opposite the dragged handle (the group's
 * center with Alt, mirroring the single-element from-center path). Scale
 * factors come from the resized union frame. A rotated member cannot absorb
 * non-uniform world scaling without shear, so the whole selection scales
 * proportionally when any member is rotated. Linear and freehand points
 * scale relative to their member's origin.
 */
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
  // Clamp the group footprint, without inflating groups that start below the
  // usual minimum or changing the proportions of individual elements.
  return Math.max(Math.min(MIN_GROUP_SIZE, size), size + delta) / size;
}

/** Normalize a rotation delta to (-PI, PI] so pointer wrap-around cannot spin the group. */
export function normalizeRotationDelta(delta: number): number {
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta <= -Math.PI) delta += Math.PI * 2;
  return delta;
}

/**
 * Map every snapshot member through a group rotation: each center orbits the
 * group center by `deltaAngle` and each angle advances by the same delta, so
 * relative layout is preserved while members spin in place like the group
 * does. Linear/freedraw points need no remapping — they rotate rigidly with
 * their element's angle.
 */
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
