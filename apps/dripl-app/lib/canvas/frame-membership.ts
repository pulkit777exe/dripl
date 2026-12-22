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

function getBoundLabels(
  element: DriplElement,
  elementsById: ReadonlyMap<string, DriplElement>
): DriplElement[] {
  const labelIds = new Set([
    element.labelId,
    ...(element.boundElements ?? []).filter(bound => bound.type === 'text').map(bound => bound.id),
  ]);
  return [...labelIds].flatMap(id => {
    const label = id ? elementsById.get(id) : undefined;
    return label?.type === 'text' && !label.isDeleted ? [label] : [];
  });
}

export function getDepartedFrameMemberUpdates(
  initialElements: ReadonlyMap<string, DriplElement>,
  elementsById: ReadonlyMap<string, DriplElement>
): Map<string, Partial<DriplElement>> {
  const updates = new Map<string, Partial<DriplElement>>();

  for (const [id, initial] of initialElements) {
    const element = elementsById.get(id);
    if (
      !element ||
      element.isDeleted ||
      element.locked ||
      (element.x === initial.x && element.y === initial.y)
    )
      continue;

    const frameId = getParentFrameId(element);
    if (!frameId || initialElements.has(frameId)) continue;

    const frame = elementsById.get(frameId);
    if (frame?.type !== 'frame' || frame.isDeleted) continue;

    if (elementIntersectsRect(elementInFrameAxes(element, frame), frame)) continue;

    for (const member of [element, ...getBoundLabels(element, elementsById)]) {
      if (member.locked || getParentFrameId(member) !== frameId) continue;
      const update: Partial<DriplElement> = { frameId: undefined };
      if (getLegacyFrameId(member.groupId) === frameId) update.groupId = undefined;
      updates.set(member.id, update);
    }
  }

  return updates;
}

/** Reconcile membership only at the end of a committed drag. Existing members
 * stay attached while they overlap their frame. New members must fit entirely. */
export function getFrameMembershipUpdates(
  initialElements: ReadonlyMap<string, DriplElement>,
  elements: readonly DriplElement[],
  elementsById: ReadonlyMap<string, DriplElement>
): Map<string, Partial<DriplElement>> {
  const updates = getDepartedFrameMemberUpdates(initialElements, elementsById);
  const frames = elements.filter(
    (element): element is FrameElement =>
      element.type === 'frame' && !element.isDeleted && !initialElements.has(element.id)
  );
  if (frames.length === 0) return updates;
  frames.reverse();
  const processed = new Set<string>();
  const groups = new Map<string, DriplElement[]>();
  for (const element of elements) {
    if (!element.groupId || element.isDeleted || getLegacyFrameId(element.groupId)) continue;
    const members = groups.get(element.groupId) ?? [];
    members.push(element);
    groups.set(element.groupId, members);
  }

  for (const [id, initial] of initialElements) {
    const element = elementsById.get(id);
    if (
      !element ||
      element.isDeleted ||
      element.locked ||
      element.type === 'frame' ||
      processed.has(id) ||
      (element.x === initial.x && element.y === initial.y)
    )
      continue;

    // A bound label follows its owner's frame rather than acquiring one independently.
    if (element.type === 'text' && element.containerId) continue;

    const currentFrameId = getParentFrameId(element);
    if (currentFrameId && !updates.has(id)) continue;

    const groupId = element.groupId;
    const group = (groupId && groups.get(groupId)) || [element];
    if (
      group.some(
        member => !initialElements.has(member.id) || member.locked || member.type === 'frame'
      )
    )
      continue;

    const members = new Map(group.map(member => [member.id, member]));
    for (const member of group) {
      for (const label of getBoundLabels(member, elementsById)) members.set(label.id, label);
    }
    for (const memberId of members.keys()) processed.add(memberId);

    // Preserve group cohesion and existing frame membership when only part of a
    // group fits. A frame moving with its children isn't a destination.
    const canEnter = [...members.values()].every(member => {
      const parentId = getParentFrameId(member);
      return (
        !member.locked &&
        (!parentId ||
          updates.has(member.id) ||
          (member.containerId && updates.has(member.containerId)))
      );
    });
    if (!canEnter) continue;

    const memberList = [...members.values()];
    const destination = frames.find(frame =>
      memberList.every(member => isFullyContainedInFrame(member, frame))
    );
    if (!destination) continue;

    for (const member of members.values()) {
      const patch: Partial<DriplElement> = { frameId: destination.id };
      const legacyFrameId = getLegacyFrameId(member.groupId);
      if (legacyFrameId && legacyFrameId === getParentFrameId(member)) {
        patch.groupId = undefined;
      }
      updates.set(member.id, patch);
    }
  }

  return updates;
}
