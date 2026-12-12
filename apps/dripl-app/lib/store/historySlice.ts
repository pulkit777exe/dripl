import type { DriplElement } from '@dripl/common';
import type { StateCreator } from 'zustand';
import { repairBindings } from '@dripl/common/arrow-binding';
import { compareZOrder } from '@/utils/zIndexUtils';
import { invalidateElementCache } from '@dripl/element/staticScene';
import type { CanvasStoreState, HistorySlice } from './types';
import {
  cloneElements,
  buildElementsById,
  pushPast,
  withHistoryBeforeMutation,
  commitPresentFromHistory,
  MAX_HISTORY,
} from './helpers';

const freshnessFields = new Set(['version', 'versionNonce', 'updated']);

function fieldsEqual(a: unknown, b: unknown): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      typeof a === 'object' &&
      typeof b === 'object' &&
      JSON.stringify(a) === JSON.stringify(b))
  );
}

function changedFields(before: DriplElement, after: DriplElement): string[] {
  if (before === after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter(
    key => !freshnessFields.has(key) && !fieldsEqual(before[key], after[key])
  );
}

/**
 * Apply the received changes to both history stacks without capturing an undo step.
 * Remote values win shared fields; historical values of unrelated fields stay intact.
 * A remote add or edit is kept even in older snapshots that lacked the element.
 */
export function rebaseHistory(
  state: Pick<CanvasStoreState, 'past' | 'future' | 'elementsById'>,
  next: ReadonlyMap<string, DriplElement>
): Pick<CanvasStoreState, 'past' | 'future'> {
  if (!state.past.length && !state.future.length) return { past: state.past, future: state.future };

  const deleted = new Set([...state.elementsById.keys()].filter(id => !next.has(id)));
  const changes = new Map<string, { element: DriplElement; keys: string[] | null }>();
  for (const [id, element] of next) {
    const previous = state.elementsById.get(id);
    const keys =
      previous && previous.type === element.type ? changedFields(previous, element) : null;
    if (keys?.length === 0) continue;
    changes.set(id, { element, keys });
  }
  if (!deleted.size && !changes.size) return { past: state.past, future: state.future };

  function rebaseSnapshot(snapshot: DriplElement[]): DriplElement[] {
    const remaining = new Map(changes);
    let reorder = false;
    const result = snapshot.flatMap(historical => {
      if (deleted.has(historical.id)) return [];
      const change = remaining.get(historical.id);
      if (!change) return [historical];
      remaining.delete(historical.id);
      const { keys, element } = change;
      if (!keys || historical.type !== element.type) {
        reorder ||= historical.fractionalIndex !== element.fractionalIndex;
        return [element];
      }
      const patched = { ...historical } as DriplElement;
      for (const key of keys) {
        if (Object.hasOwn(element, key)) patched[key] = element[key];
        else delete patched[key];
      }
      reorder ||= keys.includes('fractionalIndex');
      // Keep the server's freshness floor even when unrelated historical fields differ.
      if ((element.version ?? 0) >= (historical.version ?? 0)) {
        patched.version = element.version;
        patched.versionNonce = element.versionNonce;
        patched.updated = element.updated;
      }
      return [patched];
    });
    for (const { element } of remaining.values()) result.push(element);
    if (reorder || remaining.size) result.sort(compareZOrder);
    return result;
  }

  return { past: state.past.map(rebaseSnapshot), future: state.future.map(rebaseSnapshot) };
}

function restoreSnapshot(snapshot: DriplElement[], current: ReadonlyMap<string, DriplElement>) {
  return repairBindings(snapshot).map(element => {
    const live = current.get(element.id);
    if (live && changedFields(live, element).length === 0) return live;
    invalidateElementCache(element.id);
    return {
      ...element,
      // The server gives a deletion marker one version above the last record.
      version: live
        ? Math.max(element.version ?? 0, live.version ?? 0) + 1
        : (element.version ?? 0) + 2,
      versionNonce: Math.floor(Math.random() * 2_147_483_647),
      updated: Date.now(),
    };
  });
}

function sameElements(a: DriplElement[], b: DriplElement[]): boolean {
  return a.length === b.length && a.every((element, index) => element === b[index]);
}

export const createHistorySlice: StateCreator<CanvasStoreState, [], [], HistorySlice> = set => ({
  past: [],
  future: [],

  undo: () =>
    set(state => {
      if (state.readOnly || state.past.length === 0) return state;

      let end = state.past.length;
      let elements = state.elements;
      while (end > 0 && sameElements(elements, state.elements)) {
        elements = restoreSnapshot(state.past[--end]!, state.elementsById);
      }
      const past = state.past.slice(0, end);
      if (sameElements(elements, state.elements)) return { past };

      const future = [cloneElements(state.elements), ...state.future].slice(0, MAX_HISTORY);
      const historyPayload = commitPresentFromHistory(past, future);

      return {
        elements,
        elementsById: buildElementsById(elements),
        spatialVersion: state.spatialVersion + 1,
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  redo: () =>
    set(state => {
      if (state.readOnly || state.future.length === 0) return state;

      let start = 0;
      let elements = state.elements;
      while (start < state.future.length && sameElements(elements, state.elements)) {
        elements = restoreSnapshot(state.future[start++]!, state.elementsById);
      }
      const future = state.future.slice(start);
      if (sameElements(elements, state.elements)) return { future };

      const past = pushPast(state.past, state.elements);
      const historyPayload = commitPresentFromHistory(past, future);

      return {
        elements,
        elementsById: buildElementsById(elements),
        spatialVersion: state.spatialVersion + 1,
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  pushHistory: () =>
    set(state => {
      if (state.readOnly) return state;
      const history = withHistoryBeforeMutation(
        { past: state.past, future: state.future },
        state.elements
      );
      const historyPayload = commitPresentFromHistory(history.past, history.future);
      return {
        past: historyPayload.past,
        future: historyPayload.future,
      };
    }),

  clearHistory: () =>
    set(() => {
      return {
        past: [],
        future: [],
      };
    }),
});
