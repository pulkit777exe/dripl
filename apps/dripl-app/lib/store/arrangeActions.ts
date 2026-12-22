import { sceneChange } from './sceneState';
import type { StateCreator } from 'zustand';
import type { DriplElement } from '@dripl/common';
import { mutateElement } from '@dripl/element/mutateElement';
import { getParentFrameId, getLegacyFrameId } from '@dripl/common/frame-membership';
import {
  canTransformElement,
  expandSelectionWithGroups,
  getSelectionBounds,
  groupAncestry,
} from './selection';
import { buildBoundArrowsByShape, resolveGestureUpdates } from '@/lib/canvas/binding-sync';
import type { CanvasStoreState, CanvasSlice } from './types';
import { reorderLayers } from './layerOrder';
import {
  ensureFractionalIndexes,
  withHistoryBeforeMutation,
  commitPresentFromHistory,
} from './helpers';

function commitOrder(state: CanvasStoreState, elements: DriplElement[]) {
  if (elements.every((element, index) => element === state.elements[index])) return state;
  const history = withHistoryBeforeMutation(state, state.elements);
  return {
    ...sceneChange(state, elements),
    ...commitPresentFromHistory(history.past, history.future),
  };
}

function moveSelection(state: CanvasStoreState, ids: string[], direction: 1 | -1, toEdge = false) {
  if (state.readOnly || ids.length === 0) return state;
  const ordered = ensureFractionalIndexes(state.elements);
  const next = reorderLayers(ordered, ids, direction, toEdge, element => {
    const owner = state.elementLocks.get(element.id);
    return !element.locked && (owner === undefined || owner === state.userId);
  });
  return next === ordered ? state : commitOrder(state, next);
}

type ArrangeUnit = {
  elements: DriplElement[];
  x: number;
  y: number;
  width: number;
  height: number;
};

export function arrangementUnits(
  state: Pick<CanvasStoreState, 'elements' | 'selectedIds' | 'elementLocks' | 'userId'>
): ArrangeUnit[] {
  const elements = state.elements.filter(element => !element.isDeleted);
  const expanded = expandSelectionWithGroups(state.selectedIds, elements);
  const parents = new Map(elements.map(element => [element.id, element.id]));
  function root(id: string): string {
    let current = id;
    while (parents.get(current) !== current) current = parents.get(current)!;
    parents.set(id, current);
    return current;
  }
  function join(a: string, b: string) {
    if (parents.has(a) && parents.has(b)) parents.set(root(a), root(b));
  }
  const groups = new Map<string, string>();
  for (const element of elements) {
    if (element.groupId && !getLegacyFrameId(element.groupId)) {
      const first = groups.get(element.groupId);
      if (first) join(element.id, first);
      else groups.set(element.groupId, element.id);
    }
    const frameId = getParentFrameId(element);
    if (frameId && expanded.has(frameId)) join(element.id, frameId);
    if (element.labelId) join(element.id, element.labelId);
    if (element.type === 'text' && element.containerId) join(element.id, element.containerId);
    for (const ref of element.boundElements ?? [])
      if (ref.type === 'text') join(element.id, ref.id);
  }
  const units = new Map<string, DriplElement[]>();
  for (const element of elements) {
    const key = root(element.id);
    const members = units.get(key) ?? [];
    members.push(element);
    units.set(key, members);
  }
  return [...units.values()].flatMap(members => {
    if (
      !members.some(element => expanded.has(element.id)) ||
      members.some(element => !canTransformElement(element, state.elementLocks, state.userId))
    )
      return [];
    const box = getSelectionBounds(new Set(members.map(element => element.id)), members);
    return box
      ? [
          {
            elements: members,
            x: box.minX,
            y: box.minY,
            width: box.maxX - box.minX,
            height: box.maxY - box.minY,
          },
        ]
      : [];
  });
}

function arrange(
  state: CanvasStoreState,
  units: ArrangeUnit[],
  deltas: { x: number; y: number }[]
) {
  const primary = new Map<string, Partial<DriplElement>>();
  units.forEach((unit, index) => {
    const delta = deltas[index]!;
    if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y) || (!delta.x && !delta.y)) return;
    for (const element of unit.elements)
      primary.set(element.id, { x: element.x + delta.x, y: element.y + delta.y });
  });
  if (!primary.size) return state;
  const updates = resolveGestureUpdates(
    state.elementsById,
    primary,
    buildBoundArrowsByShape(state.elements)
  );
  const next = state.elements.map(element => {
    const patch = updates.get(element.id);
    return patch && canTransformElement(element, state.elementLocks, state.userId)
      ? mutateElement(element, patch)
      : element;
  });
  return commitOrder(state, next);
}

export const createArrangeActions: StateCreator<
  CanvasStoreState,
  [],
  [],
  Pick<
    CanvasSlice,
    | 'bringForward'
    | 'sendBackward'
    | 'bringToFront'
    | 'sendToBack'
    | 'alignElements'
    | 'distributeElements'
    | 'groupElements'
    | 'ungroupElements'
  >
> = (set, _get) => ({
  bringForward: ids => set(state => moveSelection(state, ids, 1)),
  sendBackward: ids => set(state => moveSelection(state, ids, -1)),
  bringToFront: ids => set(state => moveSelection(state, ids, 1, true)),
  sendToBack: ids => set(state => moveSelection(state, ids, -1, true)),

  alignElements: mode =>
    set(state => {
      if (state.readOnly) return state;
      const units = arrangementUnits(state);
      if (units.length < 2) return state;
      const minX = Math.min(...units.map(unit => unit.x));
      const minY = Math.min(...units.map(unit => unit.y));
      const maxX = Math.max(...units.map(unit => unit.x + unit.width));
      const maxY = Math.max(...units.map(unit => unit.y + unit.height));
      return arrange(
        state,
        units,
        units.map(unit => ({
          x:
            mode === 'left'
              ? minX - unit.x
              : mode === 'center'
                ? (minX + maxX - unit.width) / 2 - unit.x
                : mode === 'right'
                  ? maxX - unit.x - unit.width
                  : 0,
          y:
            mode === 'top'
              ? minY - unit.y
              : mode === 'middle'
                ? (minY + maxY - unit.height) / 2 - unit.y
                : mode === 'bottom'
                  ? maxY - unit.y - unit.height
                  : 0,
        }))
      );
    }),
  distributeElements: axis =>
    set(state => {
      if (state.readOnly) return state;
      const units = arrangementUnits(state);
      if (units.length < 3) return state;
      const start = (unit: ArrangeUnit) => (axis === 'horizontal' ? unit.x : unit.y);
      const size = (unit: ArrangeUnit) => (axis === 'horizontal' ? unit.width : unit.height);
      units.sort((a, b) => start(a) - start(b));
      const first = units[0]!,
        last = units.at(-1)!;
      const gap =
        (start(last) +
          size(last) -
          start(first) -
          units.reduce((sum, unit) => sum + size(unit), 0)) /
        (units.length - 1);
      let cursor = start(first);
      return arrange(
        state,
        units,
        units.map(unit => {
          const delta = cursor - start(unit);
          cursor += size(unit) + gap;
          return axis === 'horizontal' ? { x: delta, y: 0 } : { x: 0, y: delta };
        })
      );
    }),
  groupElements: ids =>
    set(state => {
      if (state.readOnly || ids.length < 2) return state;
      const idSet = expandSelectionWithGroups(new Set(ids), state.elements);
      const selectedGroups = new Set(
        state.elements
          .filter(element => idSet.has(element.id))
          .map(element => groupAncestry(element).at(-1))
          .filter(Boolean)
      );
      const members = state.elements.filter(
        element =>
          !element.isDeleted &&
          (idSet.has(element.id) || selectedGroups.has(groupAncestry(element).at(-1)))
      );
      if (
        idSet.size < 2 ||
        members.some(
          element =>
            !canTransformElement(element, state.elementLocks, state.userId) ||
            groupAncestry(element).length >= 32
        )
      )
        return state;
      const topGroups = new Set(
        members.map(element => groupAncestry(element).at(-1) ?? element.id)
      );
      if (topGroups.size < 2) return state;
      const groupId = crypto.randomUUID();

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );

      const nextElements = state.elements.map(element => {
        if (idSet.has(element.id)) {
          return mutateElement(element, {
            groupId,
            groupIds: [...groupAncestry(element), groupId],
            ...(getLegacyFrameId(element.groupId) ? { frameId: getParentFrameId(element) } : {}),
          });
        }
        return element;
      });

      const historyPayload = commitPresentFromHistory(history.past, history.future);

      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  ungroupElements: ids =>
    set(state => {
      if (state.readOnly || ids.length === 0) return state;
      const outer = new Set(
        state.elements
          .filter(element => ids.includes(element.id))
          .map(element => groupAncestry(element).at(-1))
          .filter(Boolean)
      );
      if (!outer.size) return state;
      const members = state.elements.filter(
        element => !element.isDeleted && outer.has(groupAncestry(element).at(-1))
      );
      if (members.some(element => !canTransformElement(element, state.elementLocks, state.userId)))
        return state;
      const memberIds = new Set(members.map(element => element.id));
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );

      const nextElements = state.elements.map(element => {
        if (memberIds.has(element.id)) {
          const ancestry = groupAncestry(element).slice(0, -1);
          return mutateElement(
            element,
            { groupId: ancestry.at(-1), groupIds: ancestry.length ? ancestry : undefined },
            { clearUndefined: true }
          );
        }
        return element;
      });

      const historyPayload = commitPresentFromHistory(history.past, history.future);

      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),
});
