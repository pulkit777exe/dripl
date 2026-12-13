import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

import {
  clearLocalCanvasStorage,
  loadLocalCanvasFromStorage,
  saveLocalCanvasToStorage,
  LOCAL_CANVAS_STORAGE_KEYS,
  type LocalCanvasState,
  type LocalStoragePayload,
} from '@/utils/localCanvasStorage';

const KEY = LOCAL_CANVAS_STORAGE_KEYS.STRUCTURED;

const SELECTION_CAP = 5_000;

const state: LocalCanvasState = {
  theme: 'light',
  zoom: 1,
  panX: 0,
  panY: 0,
  currentStrokeColor: '#1e1e1e',
  currentBackgroundColor: 'transparent',
  currentStrokeWidth: 2,
  currentRoughness: 1,
  currentStrokeStyle: 'solid',
  currentFillStyle: 'hachure',
  activeTool: 'select',
};

function element(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
  } as DriplElement;
}

function halfPayload(missing: 'userPreferences' | 'elementStates') {
  const full: LocalStoragePayload = {
    userPreferences: state,
    elementStates: { elements: [element('kept')] },
  };
  const { userPreferences, elementStates } = full;
  return missing === 'userPreferences' ? { elementStates } : { userPreferences };
}

describe('loadLocalCanvasFromStorage — unusable payloads', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('reports nothing saved when the key is absent', () => {
    const loaded = loadLocalCanvasFromStorage();

    expect(loaded.elements).toBeNull();
    expect(loaded.appState).toBeNull();
    expect(loaded.storageUnavailable).toBeUndefined();
  });

  it.each(['userPreferences', 'elementStates'] as const)(
    'clears a payload missing its %s half and reports nothing saved',
    missing => {
      localStorage.setItem(KEY, JSON.stringify(halfPayload(missing)));

      const loaded = loadLocalCanvasFromStorage();

      expect(loaded.elements).toBeNull();
      expect(loaded.appState).toBeNull();
      expect(localStorage.getItem(KEY)).toBeNull();
      expect(loaded.storageUnavailable).toBeUndefined();
    }
  );

  it.each([
    ['a JSON null', 'null'],
    ['a JSON number', '17'],
    ['an empty object', '{}'],
    ['a JSON string', '"canvas"'],
    ['an empty array', '[]'],
  ])('clears %s rather than trusting it as a canvas', (_label, raw) => {
    localStorage.setItem(KEY, raw);

    const loaded = loadLocalCanvasFromStorage();

    expect(loaded.elements).toBeNull();
    expect(loaded.appState).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('clears an unparseable entry and reports nothing saved', () => {
    localStorage.setItem(KEY, '{"userPreferences": {');

    const loaded = loadLocalCanvasFromStorage();

    expect(loaded.elements).toBeNull();
    expect(loaded.appState).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(loaded.storageUnavailable).toBeUndefined();
  });

  it('reports storage unavailable and keeps the entry when clearing throws', () => {
    const corrupt = 'not json at all';
    localStorage.setItem(KEY, corrupt);
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage is disabled');
    });

    const loaded = loadLocalCanvasFromStorage();

    expect(loaded.storageUnavailable).toBe(true);
    expect(loaded.elements).toBeNull();
    expect(loaded.appState).toBeNull();
    expect(removeItem).toHaveBeenCalledWith(KEY);
    expect(localStorage.getItem(KEY)).toBe(corrupt);
  });

  it('does not report storage unavailable when the entry can be cleared', () => {
    saveLocalCanvasToStorage([element('a')], state);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    localStorage.setItem(KEY, '}{');

    const loaded = loadLocalCanvasFromStorage();

    expect(loaded.storageUnavailable).toBeUndefined();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});

describe('saveLocalCanvasToStorage — the stored selection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it.each([
    ['a Set', (ids: string[]) => new Set(ids)],
    ['an array', (ids: string[]) => ids],
  ])('round-trips a selection supplied as %s', (_label, make) => {
    const ids = ['a', 'b', 'c'];

    saveLocalCanvasToStorage([element('a')], state, make(ids));

    expect(loadLocalCanvasFromStorage().selectedIds).toEqual(ids);
  });

  it('stores no selection when none is given', () => {
    saveLocalCanvasToStorage([element('a')], state);

    expect(loadLocalCanvasFromStorage().selectedIds).toBeUndefined();
  });

  it('caps a selection far larger than the cap', () => {
    const ids = Array.from({ length: SELECTION_CAP + 25 }, (_, i) => `e${i}`);

    saveLocalCanvasToStorage([element('a')], state, ids);

    const loaded = loadLocalCanvasFromStorage();
    expect(loaded.selectedIds).toHaveLength(SELECTION_CAP);
    expect(loaded.selectedIds![0]).toBe('e0');
    expect(loaded.selectedIds).not.toContain(`e${SELECTION_CAP}`);
  });

  it('does not cap a selection at the cap', () => {
    const ids = Array.from({ length: SELECTION_CAP }, (_, i) => `e${i}`);

    saveLocalCanvasToStorage([element('a')], state, ids);

    expect(loadLocalCanvasFromStorage().selectedIds).toHaveLength(SELECTION_CAP);
  });
});

describe('clearLocalCanvasStorage', () => {
  it('removes the stored scene', () => {
    saveLocalCanvasToStorage([element('a')], state);
    expect(localStorage.getItem(KEY)).not.toBeNull();

    clearLocalCanvasStorage();

    expect(localStorage.getItem(KEY)).toBeNull();
    expect(loadLocalCanvasFromStorage().elements).toBeNull();
  });

  it('is a no-op when there is nothing stored', () => {
    expect(() => clearLocalCanvasStorage()).not.toThrow();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('swallows a throwing removal instead of propagating it', () => {
    localStorage.setItem(KEY, '{}');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage is disabled');
    });

    expect(() => clearLocalCanvasStorage()).not.toThrow();
  });
});

describe('the per-element size estimate', () => {
  it.each([
    ['zero elements', 0],
    ['one element', 1],
    ['two elements', 2],
    ['exactly the sample size', 64],
    ['one past the sample size', 65],
    ['far past the sample size', 500],
  ])('saves a scene of %s without hitting the empty-sample fallback', (_label, count) => {
    const elements = Array.from({ length: count }, (_, i) => element(`e${i}`));

    const result = saveLocalCanvasToStorage(elements, state);

    expect(typeof result.ok).toBe('boolean');
    if (result.ok) {
      expect(loadLocalCanvasFromStorage().elements).toHaveLength(count);
    } else {
      expect(result.error).toBeInstanceOf(Error);
    }
  });

  it('round-trips a small scene intact', () => {
    const elements = [element('a'), element('b')];

    expect(saveLocalCanvasToStorage(elements, state).ok).toBe(true);
    expect(loadLocalCanvasFromStorage().elements).toHaveLength(2);
  });
});
