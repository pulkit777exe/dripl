import type { DriplElement } from '@dripl/common';
import { getLegacyFrameId, getParentFrameId } from '@dripl/common/frame-membership';
import { getElementBounds } from '@dripl/math/intersection';

export function canTransformElement(
  element: DriplElement,
  locks: ReadonlyMap<string, string>,
  userId: string | null
): boolean {
  const owner = locks.get(element.id);
  return !element.isDeleted && !element.locked && (owner === undefined || owner === userId);
}

export function groupAncestry(element: DriplElement): string[] {
  if (element.groupIds?.length && (!element.groupId || element.groupIds.at(-1) === element.groupId))
    return element.groupIds;
  return element.groupId && !getLegacyFrameId(element.groupId) ? [element.groupId] : [];
}

export function selectionInGroup(
  element: DriplElement,
  elements: readonly DriplElement[],
  scope: string
): Set<string> {
  const path = groupAncestry(element);
  const index = path.indexOf(scope);
  const child = index > 0 ? path[index - 1] : undefined;
  return new Set(
    elements
      .filter(
        item =>
          !item.isDeleted &&
          !item.locked &&
          (child ? groupAncestry(item).includes(child) : item.id === element.id)
      )
      .map(item => item.id)
  );
}

export function expandSelectionWithGroups(
  ids: Set<string>,
  sceneElements: DriplElement[]
): Set<string> {
  const expanded = new Set(
    sceneElements
      .filter(element => ids.has(element.id) && !element.isDeleted && !element.locked)
      .map(element => element.id)
  );
  if (expanded.size === 0) return expanded;

  const frameIds = new Set<string>();
  for (const element of sceneElements) {
    if (element.type === 'frame' && !element.isDeleted) frameIds.add(element.id);
  }

  function getGroupId(element: DriplElement): string | undefined {
    const legacyFrameId = getLegacyFrameId(element.groupId);
    return legacyFrameId && frameIds.has(legacyFrameId)
      ? undefined
      : (groupAncestry(element).at(-1) ?? element.groupId);
  }

  const groupIds = new Set<string>();
  sceneElements.forEach(element => {
    const groupId = getGroupId(element);
    if (expanded.has(element.id) && groupId) groupIds.add(groupId);
  });

  if (groupIds.size > 0) {
    sceneElements.forEach(element => {
      const groupId = getGroupId(element);
      if (groupId && groupIds.has(groupId) && !element.isDeleted && !element.locked)
        expanded.add(element.id);
    });
  }

  if ([...frameIds].some(id => expanded.has(id))) {
    for (const element of sceneElements) {
      const frameId = getParentFrameId(element);
      if (
        frameId &&
        frameIds.has(frameId) &&
        expanded.has(frameId) &&
        !element.isDeleted &&
        !element.locked
      ) {
        expanded.add(element.id);
      }
    }
  }

  return expanded;
}

export interface SelectionBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function getSelectionBounds(
  selected: Set<string>,
  sceneElements: DriplElement[]
): SelectionBounds | null {
  const selectedElements = sceneElements.filter(element => selected.has(element.id));
  if (selectedElements.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  selectedElements.forEach(element => {
    const bounds = getElementBounds(element);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  });

  return { minX, minY, maxX, maxY };
}
