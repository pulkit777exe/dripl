import type { StateCreator } from 'zustand';
import type { DriplElement, LinearElement, TextElement } from '@dripl/common';
import { collectCascadeDeleteIds } from '@dripl/common/cascade-delete';
import { compareElementFreshness } from '@dripl/common/reconciliation';
import { generateKeyBetween } from 'fractional-indexing';
import { invalidateElementCache } from '@dripl/element/staticScene';
import { sortElementsByZIndex } from '@/utils/zIndexUtils';
import { mutateElement } from '@dripl/element/mutateElement';
import { updateArrowLabelPosition } from '@/utils/textBindingUtils';
import {
  buildBoundArrowIndex,
  syncBoundArrowsAfterMove,
  syncBoundLabelsAfterMove,
  unbindBindingsForDeletion,
} from '@/lib/canvas/arrow-binding-coordinator';
import { projectStyleForElement } from '@/lib/canvas/style-transfer';
import type { CanvasStoreState, CanvasSlice } from './types';
import { sceneChange, sceneElementPosition } from './sceneState';
import {
  cloneElements,
  sortedInsert,
  buildElementsById,
  ensureFractionalIndexes,
  generateFractionalIndexAfterAll,
  withHistoryBeforeMutation,
  commitPresentFromHistory,
} from './helpers';

/**
 * Element CRUD actions — extracted from `canvasSlice.ts`.
 *
 * Everything that mutates the element array with history: full replaces,
 * adds, versioned updates, transient (history-free) updates, deletes with
 * cascade unbinding, and the store-backed cascade-id resolver.
 */

function restoreUniqueElements(elements: DriplElement[]): DriplElement[] {
  const byId = new Map<string, DriplElement>();
  for (const element of elements) {
    const previous = byId.get(element.id);
    if (!previous || compareElementFreshness(element, previous) > 0) byId.set(element.id, element);
  }
  return cloneElements(sortElementsByZIndex(ensureFractionalIndexes([...byId.values()])));
}

export const createElementActions: StateCreator<
  CanvasStoreState,
  [],
  [],
  Pick<
    CanvasSlice,
    | 'setElements'
    | 'addElement'
    | 'addElements'
    | 'updateElement'
    | 'updateElementTransient'
    | 'updateElementsTransient'
    | 'deleteElements'
    | 'collectCascadeDeleteIds'
    | 'translateElements'
    | 'applyStyleToElements'
  >
> = (set, get) => ({
  setElements: (elements, options) =>
    set(state => {
      const next = sceneChange(state, restoreUniqueElements(elements));
      for (const id of state.elementsById.keys()) {
        const previous = state.elementsById.get(id);
        const replacement = next.elementsById.get(id);
        if (
          !replacement ||
          previous?.version !== replacement.version ||
          previous?.versionNonce !== replacement.versionNonce
        ) {
          invalidateElementCache(id);
        }
      }
      if (options?.skipHistory) return next;

      const history = withHistoryBeforeMutation(state, state.elements);
      return {
        ...next,
        ...commitPresentFromHistory(history.past, history.future),
      };
    }),

  addElement: element =>
    set(state => {
      if (state.elementsById.has(element.id)) {
        return state;
      }
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const withIndex =
        element.fractionalIndex != null
          ? element
          : { ...element, fractionalIndex: generateFractionalIndexAfterAll(state.elements) };
      const nextElements = sortedInsert(state.elements, withIndex);
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  addElements: elements =>
    set(state => {
      if (elements.length === 0) return state;
      const incomingIds = new Set<string>();
      const deduped = elements.filter(element => {
        if (state.elementsById.has(element.id) || incomingIds.has(element.id)) return false;
        incomingIds.add(element.id);
        return true;
      });
      if (deduped.length === 0) return state;

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      let lastKey = state.elements[state.elements.length - 1]?.fractionalIndex ?? null;
      const prepared = deduped.map(element => {
        if (element.fractionalIndex != null) return element;
        lastKey = generateKeyBetween(lastKey, null);
        return { ...element, fractionalIndex: lastKey };
      });
      const currentElements = sortElementsByZIndex([...state.elements, ...prepared]);
      const historyPayload = commitPresentFromHistory(history.past, history.future);

      return {
        ...sceneChange(state, currentElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  updateElement: (id, updates) =>
    set(state => {
      const previous = state.elementsById.get(id);
      if (!previous || (updates.id !== undefined && updates.id !== id)) return state;

      const updated = mutateElement(previous, updates);

      // No-op guard: if nothing changed, skip history and state update
      if (updated === previous) return state;

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );

      const nextElements = state.elements.map(e => (e.id === id ? updated : e));

      // Auto-reposition arrow label if arrow points changed
      if (updated.type === 'arrow' && updated.labelId) {
        const pointsChanged = 'points' in updates;
        if (pointsChanged) {
          const labelElement = state.elementsById.get(updated.labelId) as TextElement | undefined;
          if (labelElement) {
            const positionedLabel = updateArrowLabelPosition(
              updated as LinearElement,
              labelElement
            );
            if (positionedLabel !== labelElement) {
              // Keep the label as a single scene element. Appending the
              // repositioned label created a duplicate on every arrow move.
              const repositioned = mutateElement(labelElement, {
                x: positionedLabel.x,
                y: positionedLabel.y,
              });
              const labelIndex = nextElements.findIndex(element => element.id === repositioned.id);
              if (labelIndex === -1) {
                nextElements.push(repositioned);
              } else {
                nextElements[labelIndex] = repositioned;
              }
            }
          }
        }
      }

      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(
          state,
          previous.fractionalIndex === updated.fractionalIndex
            ? nextElements
            : sortElementsByZIndex(nextElements)
        ),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  updateElementTransient: (id, updates) => get().updateElementsTransient(new Map([[id, updates]])),

  updateElementsTransient: updates =>
    set(state => {
      let nextElements: DriplElement[] | undefined;
      let orderChanged = false;
      const changedIds: string[] = [];

      for (const [id, patch] of updates) {
        if (patch.id !== undefined && patch.id !== id) continue;
        const position = sceneElementPosition(state, id);
        if (position === undefined) continue;
        const previous = state.elements[position]!;
        const updated = mutateElement(previous, patch);
        if (updated === previous) continue;
        nextElements ??= state.elements.slice();
        nextElements[position] = updated;
        changedIds.push(id);
        orderChanged ||= updated.fractionalIndex !== previous.fractionalIndex;
      }

      if (!nextElements) return state;
      return orderChanged
        ? sceneChange(state, sortElementsByZIndex(nextElements))
        : sceneChange(state, nextElements, changedIds);
    }),

  deleteElements: (ids, options) =>
    set(state => {
      if (ids.length === 0) return state;
      const idSet = new Set(ids);
      const detached = unbindBindingsForDeletion(idSet, state.elements, state.elementsById);
      const remaining = detached.filter(element => !idSet.has(element.id));
      if (remaining.length === state.elements.length) return state;

      idSet.forEach(id => invalidateElementCache(id));
      const next = sceneChange(state, remaining);
      // Eraser batches can share the checkpoint created at stroke start.
      if (options?.skipHistory) return next;
      const history = withHistoryBeforeMutation(state, state.elements);
      return { ...next, ...commitPresentFromHistory(history.past, history.future) };
    }),
  collectCascadeDeleteIds: seedIds => {
    const state = get();
    return collectCascadeDeleteIds(seedIds, state.elements);
  },

  translateElements: (ids, dx, dy) =>
    set(state => {
      if (ids.length === 0 || (dx === 0 && dy === 0)) return state;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return state;
      const idSet = new Set(ids);

      const nextElements = state.elements.map(el => {
        if (!idSet.has(el.id) || el.locked) return el;
        return mutateElement(el, { x: el.x + dx, y: el.y + dy });
      });
      const movedIds = new Set<string>();
      nextElements.forEach((el, i) => {
        if (el !== state.elements[i]) movedIds.add(el.id);
      });
      if (movedIds.size === 0) return state;

      // Keep bound arrows/labels glued, mirroring the drag path: binding
      // updates are computed against the moved scene, then committed in the
      // same history entry.
      const nextMap = buildElementsById(nextElements);
      const boundUpdates = new Map<string, Partial<DriplElement>>();
      syncBoundArrowsAfterMove(movedIds, nextMap, buildBoundArrowIndex(nextElements), boundUpdates);
      syncBoundLabelsAfterMove(movedIds, nextMap, boundUpdates);
      boundUpdates.forEach((partial, id) => {
        const prev = nextMap.get(id);
        if (!prev) return;
        const updated = mutateElement(prev, partial);
        if (updated === prev) return;
        const index = nextElements.findIndex(el => el.id === id);
        if (index !== -1) nextElements[index] = updated;
        nextMap.set(id, updated);
        movedIds.add(id);
      });

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  applyStyleToElements: (ids, style) =>
    set(state => {
      if (ids.length === 0) return state;
      const idSet = new Set(ids);
      let changed = false;
      const nextElements = state.elements.map(el => {
        if (!idSet.has(el.id) || el.locked) return el;
        const updated = mutateElement(el, projectStyleForElement(style, el));
        if (updated !== el) changed = true;
        return updated;
      });
      if (!changed) return state;
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),
});
