import type { DriplElement, FrameElement, Point } from '@dripl/common';
import { getLegacyFrameId, getParentFrameId } from '@dripl/common/frame-membership';
import {
  elementIntersectsRect,
  getElementBounds,
  inverseRotatePoint,
} from '@dripl/math/intersection';

function toFrameAxes(point: Point, frame: FrameElement): Point {
  const angle = frame.angle ?? 0;
  if (!angle) return point;
  return inverseRotatePoint(point, frame.x + frame.width / 2, frame.y + frame.height / 2, angle);
}

function elementInFrameAxes(element: DriplElement, frame: FrameElement): DriplElement {
  const angle = frame.angle ?? 0;
  if (!angle) return element;
  const center = toFrameAxes(
    { x: element.x + element.width / 2, y: element.y + element.height / 2 },
    frame
  );
  return {
    ...element,
    x: center.x - element.width / 2,
    y: center.y - element.height / 2,
    angle: (element.angle ?? 0) - angle,
  };
}

export function isFullyContainedInFrame(element: DriplElement, frame: FrameElement): boolean {
  const bounds = getElementBounds(elementInFrameAxes(element, frame));
  return (
    bounds.x >= frame.x &&
    bounds.y >= frame.y &&
    bounds.x + bounds.width <= frame.x + frame.width &&
    bounds.y + bounds.height <= frame.y + frame.height
  );
}

/** Pick the topmost containing frame from the scene's back-to-front order. */
export function findContainingFrame(
  elements: readonly DriplElement[],
  element: DriplElement
): FrameElement | undefined {
  if (element.type === 'frame') return undefined;
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const candidate = elements[index];
    if (
      candidate?.type === 'frame' &&
      !candidate.isDeleted &&
      isFullyContainedInFrame(element, candidate)
    ) {
      return candidate;
    }
  }
  return undefined;
}

export function isPointVisibleInParentFrame(
  point: Point,
  element: DriplElement,
  elementsById: ReadonlyMap<string, DriplElement>
): boolean {
  const frameId = getParentFrameId(element);
  const frame = frameId ? elementsById.get(frameId) : undefined;
  if (frame?.type !== 'frame' || frame.isDeleted) return true;
  const local = toFrameAxes(point, frame);
  return (
    local.x >= frame.x &&
    local.x <= frame.x + frame.width &&
    local.y >= frame.y &&
    local.y <= frame.y + frame.height
  );
}

/** Detach individually dragged members after they leave the clip completely. */
export function getDepartedFrameMemberUpdates(
  initialElements: ReadonlyMap<string, DriplElement>,
  elementsById: ReadonlyMap<string, DriplElement>
): Map<string, Partial<DriplElement>> {
  const updates = new Map<string, Partial<DriplElement>>();

  for (const [id, initial] of initialElements) {
    const element = elementsById.get(id);
    if (!element || element.isDeleted || (element.x === initial.x && element.y === initial.y))
      continue;

    const frameId = getParentFrameId(element);
    if (!frameId || initialElements.has(frameId)) continue;

    const frame = elementsById.get(frameId);
    if (frame?.type !== 'frame' || frame.isDeleted) continue;

    if (elementIntersectsRect(elementInFrameAxes(element, frame), frame)) continue;

    const update: Partial<DriplElement> = { frameId: undefined };
    if (getLegacyFrameId(element.groupId) === frameId) update.groupId = undefined;
    updates.set(id, update);
  }

  return updates;
}
