import { sceneChange, sceneElementPosition } from './sceneState';
import { compareElementFreshness } from '@dripl/common/reconciliation';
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
 * scene publication through sceneChange.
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
      if (options?.skipHistory) {
        elements.forEach(el => {
          const prev = state.elementsById.get(el.id);
          if (prev && prev.version !== (el.version ?? 0)) {
            invalidateElementCache(el.id);
          }
        });
        const next = restoreUniqueElements(elements);
        const elementsById = buildElementsById(next);
        for (const id of state.elementsById.keys()) {
          if (!elementsById.has(id)) invalidateElementCache(id);
        }
        return {
          ...(options.preserveRemoteHistory ? rebaseHistory(state, elementsById) : {}),
          ...sceneChange(state, next),
        };
      }
      if (state.readOnly) return state;
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const nextElements = restoreUniqueElements(elements);
      const nextIds = new Set(nextElements.map(element => element.id));
      for (const id of state.elementsById.keys()) {
        if (!nextIds.has(id)) invalidateElementCache(id);
      }
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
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
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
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
            }
          }
        }
      }

      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, nextElements),
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  updateElementTransient: (id, updates) => get().updateElementsTransient(new Map([[id, updates]])),

  updateElementsTransient: updates =>
    set(state => {
      if (state.readOnly) return state;
      let nextElements: DriplElement[] | undefined;
      let orderChanged = false;
      const changedIds: string[] = [];

      for (const [id, patch] of updates) {
        if (patch.id !== undefined && patch.id !== id) continue;
        const position = sceneElementPosition(state, id);
        if (position === undefined) continue;
        const previous = state.elements[position]!;
        const updated = mutateElement(previous, patch, { clearUndefined: true });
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

      // Step 4: Invalidate caches, push history (unless the caller owns the
      // undo step — the eraser pushes once per stroke and deletes live per
      // batch, so per-batch history would shred one stroke into N undo steps).
      idSet.forEach(id => invalidateElementCache(id));

      if (options?.skipHistory) {
        return {
          ...sceneChange(state, finalElements),
          selectedIds: new Set(
            Array.from(state.selectedIds).filter(selectedId => !idSet.has(selectedId))
          ),
        };
      }

      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        ...sceneChange(state, finalElements),
        selectedIds: new Set(
          Array.from(state.selectedIds).filter(selectedId => !idSet.has(selectedId))
        ),
        past: historyPayload.past,
        future: historyPayload.future,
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
