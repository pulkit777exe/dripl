import type { DriplElement } from '@dripl/common';
import type { CanvasSlice } from './types';

/** Read-only ID view over one ordered scene snapshot. */
class SceneElementIndex implements ReadonlyMap<string, DriplElement> {
  readonly [Symbol.toStringTag] = 'SceneElementIndex';
  readonly #positions: ReadonlyMap<string, number>;
  readonly #elements: readonly DriplElement[];

  constructor(elements: readonly DriplElement[], sameOrder?: SceneElementIndex) {
    this.#elements = elements;
    if (sameOrder) {
      this.#positions = sameOrder.#positions;
    } else {
      const positions = new Map<string, number>();
      elements.forEach((element, index) => positions.set(element.id, index));
      this.#positions = positions;
    }
  }

  get size() {
    return this.#positions.size;
  }

  positionOf(id: string) {
    return this.#positions.get(id);
  }

  get(id: string) {
    const position = this.positionOf(id);
    return position === undefined ? undefined : this.#elements[position];
  }

  has(id: string) {
    return this.#positions.has(id);
  }

  keys() {
    return this.#positions.keys();
  }

  *values(): MapIterator<DriplElement> {
    for (const position of this.#positions.values()) yield this.#elements[position]!;
    return undefined;
  }

  *entries(): MapIterator<[string, DriplElement]> {
    for (const [id, position] of this.#positions) {
      yield [id, this.#elements[position]!];
    }
    return undefined;
  }

  [Symbol.iterator]() {
    return this.entries();
  }

  forEach(
    callback: (element: DriplElement, id: string, index: ReadonlyMap<string, DriplElement>) => void,
    thisArg?: unknown
  ) {
    for (const [id, position] of this.#positions) {
      callback.call(thisArg, this.#elements[position]!, id, this);
    }
  }
}

export function sceneElementPosition(
  state: Pick<CanvasSlice, 'elements' | 'elementsById'>,
  id: string
): number | undefined {
  if (state.elementsById instanceof SceneElementIndex) return state.elementsById.positionOf(id);
  const position = state.elements.findIndex(element => element.id === id);
  return position === -1 ? undefined : position;
}

export function initialSceneState() {
  const elements: DriplElement[] = [];
  return { elements, elementsById: new SceneElementIndex(elements) };
}

/** Publish a coherent scene and spatial revision in the caller's Zustand write. */
export function sceneChange(state: CanvasSlice, elements: DriplElement[], changedIds?: string[]) {
  // Only in-place element substitutions can reuse the ID positions and supply
  // partial spatial hints. Insertions, removals and reorders rebuild the index.
  const currentIndex = state.elementsById;
  const sameOrder =
    changedIds && currentIndex instanceof SceneElementIndex ? currentIndex : undefined;
  const spatialVersion = state.spatialVersion + 1;
  const elementsById = new SceneElementIndex(elements, sameOrder);
  const selectedIds =
    !changedIds && [...state.selectedIds].some(id => !elementsById.has(id))
      ? new Set([...state.selectedIds].filter(id => elementsById.has(id)))
      : state.selectedIds;
  return {
    elements,
    elementsById,
    selectedIds,
    spatialVersion,
    spatialChangedIds: changedIds
      ? Array.from(
          new Set([
            ...(state.spatialChangedIdsVersion === state.spatialVersion
              ? state.spatialChangedIds
              : []),
            ...changedIds,
          ])
        )
      : [],
    spatialChangedIdsVersion: changedIds ? spatialVersion : 0,
  };
}
