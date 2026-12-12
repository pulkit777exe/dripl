import type { StateCreator } from 'zustand';
import type { DriplElement, LinearElement, TextElement } from '@dripl/common';
import { collectCascadeDeleteIds } from '@dripl/common/cascade-delete';
import { generateKeyBetween } from 'fractional-indexing';
import { invalidateElementCache } from '@dripl/element/staticScene';
import { isValidFractionalIndex, sortElementsByZIndex } from '@/utils/zIndexUtils';
import { mutateElement } from '@dripl/element/mutateElement';
import { updateArrowLabelPosition } from '@/utils/textBindingUtils';
import {
  buildBoundArrowIndex,
  syncBoundArrowsAfterMove,
  syncBoundLabelsAfterMove,
  unbindBindingsForDeletion,
} from '@/lib/canvas/arrow-binding-coordinator';
import { projectStyleForElement } from '@/lib/canvas/style-transfer';
import { rebaseHistory } from './historySlice';
import type { CanvasStoreState, CanvasSlice } from './types';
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
 * cascade unbinding, and the store-backed cascade-id resolver. Owns the
 * transient spatial-index hint bookkeeping via `mergeTransientChangedIds`.
 */

function mergeTransientChangedIds(state: CanvasStoreState, ids: Iterable<string>): string[] {
  const previous =
    state.spatialChangedIdsVersion === state.spatialVersion ? state.spatialChangedIds : [];
  return Array.from(new Set([...previous, ...ids]));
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
      if (options?.skipHistory) {
        elements.forEach(el => {
          const prev = state.elementsById.get(el.id);
          if (prev && prev.version !== (el.version ?? 0)) {
            invalidateElementCache(el.id);
          }
        });
        const withIndexes = ensureFractionalIndexes(elements);
        const sorted = sortElementsByZIndex(withIndexes);
        const next = cloneElements(sorted);
        const elementsById = buildElementsById(next);
        for (const id of state.elementsById.keys()) {
          if (!elementsById.has(id)) invalidateElementCache(id);
        }
        return {
          ...(options.preserveRemoteHistory ? rebaseHistory(state, elementsById) : {}),
          elements: next,
          elementsById,
          spatialVersion: state.spatialVersion + 1,
        };
      }
      if (state.readOnly) return state;
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const withIndexes = ensureFractionalIndexes(elements);
      const sorted = sortElementsByZIndex(withIndexes);
      const nextElements = cloneElements(sorted);
      const nextIds = new Set(nextElements.map(element => element.id));
      for (const id of state.elementsById.keys()) {
        if (!nextIds.has(id)) invalidateElementCache(id);
      }
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        elements: nextElements,
        elementsById: buildElementsById(nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),

  addElement: element =>
    set(state => {
      if (state.readOnly || state.elementsById.has(element.id)) {
        return state;
      }
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const withIndex =
        element.fractionalIndex && isValidFractionalIndex(element.fractionalIndex)
          ? element
          : { ...element, fractionalIndex: generateFractionalIndexAfterAll(state.elements) };
      const indexTaken = state.elements.some(item => item.fractionalIndex === withIndex.fractionalIndex);
      const prepared = indexTaken
        ? { ...withIndex, fractionalIndex: generateFractionalIndexAfterAll(state.elements) }
        : withIndex;
      const nextElements = sortedInsert(state.elements, prepared);
      const nextMap = new Map(state.elementsById);
      nextMap.set(prepared.id, prepared);
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        elements: nextElements,
        elementsById: nextMap,
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),

  addElements: elements =>
    set(state => {
      if (state.readOnly || elements.length === 0) return state;
      const seen = new Set(state.elementsById.keys());
      const deduped = elements.filter(element => {
        if (seen.has(element.id)) return false;
        seen.add(element.id);
        return true;
      });
      if (deduped.length === 0) return state;

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const indexes = new Set(state.elements.map(element => element.fractionalIndex));
      let lastKey = state.elements.at(-1)?.fractionalIndex ?? null;
      const prepared = deduped.map(element => {
        const key = element.fractionalIndex;
        if (key && !indexes.has(key) && isValidFractionalIndex(key)) {
          indexes.add(key);
          if (!lastKey || key > lastKey) lastKey = key;
          return element;
        }
        lastKey = generateKeyBetween(lastKey, null);
        indexes.add(lastKey);
        return { ...element, fractionalIndex: lastKey };
      });
      const currentElements = ensureFractionalIndexes([...state.elements, ...prepared]);
      const nextMap = buildElementsById(currentElements);
      const historyPayload = commitPresentFromHistory(history.past, history.future);

      return {
        elements: currentElements,
        elementsById: nextMap,
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),

  updateElement: (id, updates) =>
    set(state => {
      const previous = state.elementsById.get(id);
      if (state.readOnly || !previous) return state;
      if (previous.locked && !(updates.locked === false && Object.keys(updates).length === 1)) return state;

      const updated = mutateElement(previous, updates, { clearUndefined: true });

      // No-op guard: if nothing changed, skip history and state update
      if (updated === previous) return state;

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );

      const nextElements = state.elements.map(e => (e.id === id ? updated : e));
      const nextMap = new Map(state.elementsById);
      nextMap.set(id, updated);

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
              // repositioned label created a duplicate on every arrow move,
              // while the id-to-element map silently contained only the last
              // copy. Update the existing entry in both representations.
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
              nextMap.set(repositioned.id, repositioned);
            }
          }
        }
      }

      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        elements: nextElements,
        elementsById: nextMap,
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),

  updateElementTransient: (id, updates) =>
    set(state => {
      const previous = state.elementsById.get(id);
      if (state.readOnly || !previous) return state;

      const updated = mutateElement(previous, updates, { clearUndefined: true });

      // No-op guard: if nothing changed, skip state update
      if (updated === previous) return state;

      const nextElements = state.elements.map(e => (e.id === id ? updated : e));
      // Transient gestures update the same map in place. The array identity
      // still changes (and drives React/render invalidation), while avoiding a
      // full O(n) Map clone for every pointer move. This is safe because no
      // React subscriber selects the map itself: all reads are imperative via
      // getState() (always fresh) or flow through the `elements` array, whose
      // identity changes on every write here. Do not add a `useX(state =>
      // state.elementsById)` subscription without revisiting this.
      state.elementsById.set(id, updated);

      return {
        elements: nextElements,
        elementsById: state.elementsById,
        spatialVersion: state.spatialVersion + 1,
        spatialChangedIds: mergeTransientChangedIds(state, [id]),
        spatialChangedIdsVersion: state.spatialVersion + 1,
      };
    }),

  updateElementsTransient: updates =>
    set(state => {
      if (state.readOnly || updates.size === 0) return state;

      // Single pass over the scene without building an id→index map: the
      // hot path (drag/resize frames) usually carries one changed element,
      // and a throwaway O(n) Map per frame was pure allocation.
      const nextElements = state.elements.slice();
      let changed = false;

      for (let index = 0; index < nextElements.length; index += 1) {
        const previous = nextElements[index];
        if (!previous) continue;
        const elementUpdates = updates.get(previous.id);
        if (!elementUpdates) continue;

        const updated = mutateElement(previous, elementUpdates, { clearUndefined: true });
        if (updated === previous) continue;

        nextElements[index] = updated;
        state.elementsById.set(previous.id, updated);
        changed = true;
      }

      if (!changed) return state;
      const nextSpatialVersion = state.spatialVersion + 1;
      return {
        elements: nextElements,
        elementsById: state.elementsById,
        spatialVersion: nextSpatialVersion,
        spatialChangedIds: mergeTransientChangedIds(state, updates.keys()),
        spatialChangedIdsVersion: nextSpatialVersion,
      };
    }),

  deleteElements: (ids, options) =>
    set(state => {
      if (state.readOnly || ids.length === 0) return state;
      const idSet = new Set(ids.filter(id => !state.elementsById.get(id)?.locked));

      // Detach bindings for deleted shapes/arrows before removing elements.
      const nextElements = unbindBindingsForDeletion(idSet, state.elements, state.elementsById);

      // Step 3: Filter out the deleted elements themselves
      const remainingElements = nextElements.filter(el => !idSet.has(el.id));
      if (remainingElements.length === state.elements.length) return state;

      // Surviving elements can lose bindings. Give those edits a new version
      // for collaboration and keep ID lookups in sync with the scene array.
      const finalElements = remainingElements.map(element => {
        const previous = state.elementsById.get(element.id);
        return previous && previous !== element ? mutateElement(previous, element, { clearUndefined: true }) : element;
      });
      const nextMap = buildElementsById(finalElements);

      // Step 4: Invalidate caches, push history (unless the caller owns the
      // undo step — the eraser pushes once per stroke and deletes live per
      // batch, so per-batch history would shred one stroke into N undo steps).
      idSet.forEach(id => invalidateElementCache(id));

      if (options?.skipHistory) {
        return {
          elements: finalElements,
          elementsById: nextMap,
          selectedIds: new Set(
            Array.from(state.selectedIds).filter(selectedId => !idSet.has(selectedId))
          ),
          spatialVersion: state.spatialVersion + 1,
        };
      }

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        elements: finalElements,
        elementsById: nextMap,
        selectedIds: new Set(
          Array.from(state.selectedIds).filter(selectedId => !idSet.has(selectedId))
        ),
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),
  collectCascadeDeleteIds: seedIds => {
    const state = get();
    return collectCascadeDeleteIds(seedIds, state.elements);
  },

  translateElements: (ids, dx, dy) =>
    set(state => {
      if (state.readOnly || ids.length === 0 || (dx === 0 && dy === 0)) return state;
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
      syncBoundArrowsAfterMove(
        movedIds,
        nextMap,
        buildBoundArrowIndex(nextElements),
        boundUpdates
      );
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
        elements: nextElements,
        elementsById: nextMap,
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),

  applyStyleToElements: (ids, style) =>
    set(state => {
      if (state.readOnly || ids.length === 0) return state;
      const idSet = new Set(ids);
      let changed = false;
      const nextElements = state.elements.map(el => {
        if (!idSet.has(el.id) || el.locked) return el;
        const updated = mutateElement(el, projectStyleForElement(style, el));
        if (updated !== el) changed = true;
        return updated;
      });
      if (!changed) return state;
      const nextMap = buildElementsById(nextElements);
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        elements: nextElements,
        elementsById: nextMap,
        past: historyPayload.past,
        future: historyPayload.future,
        spatialVersion: state.spatialVersion + 1,
      };
    }),
});
