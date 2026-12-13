import { describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';
import {
  applyRestoredAppState,
  isHexColor,
  reconcileScene,
  restoreAppState,
  restoredSceneMap,
  restoreElements,
  serializeScene,
  type AppStateActions,
  type RestoredAppState,
} from '@/lib/scene';

const rect = (id: string, extra: Partial<DriplElement> = {}): DriplElement =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
    ...extra,
  }) as DriplElement;

describe('restoreAppState — appearance fields', () => {
  it('keeps a valid appearance value and rejects each invalid spelling', () => {
    const rows: Array<[keyof RestoredAppState, unknown, unknown]> = [
      ['currentStrokeColor', '#6965db', 7],
      ['currentBackgroundColor', '#FAFAF7', null],
      ['currentStrokeWidth', 4, '4'],
      ['currentRoughness', 1.5, Number.NaN],
      ['currentStrokeStyle', 'dotted', 'zigzag'],
      ['currentFillStyle', 'cross-hatch', 'spiral'],
    ];

    for (const [key, valid, invalid] of rows) {
      expect(restoreAppState({ [key]: valid })).toEqual({ [key]: valid });
      expect(restoreAppState({ [key]: invalid })).toEqual({});
    }
  });

  it('drops a non-finite pan as a pair, not as a half-set value', () => {
    expect(restoreAppState({ panX: 1, panY: Number.NaN })).toEqual({});
    expect(restoreAppState({ panX: Number.POSITIVE_INFINITY, panY: 2 })).toEqual({});
    expect(restoreAppState({ panX: 1, panY: '2' })).toEqual({});
    expect(restoreAppState({ panX: 3, panY: 4 })).toEqual({ panX: 3, panY: 4 });
  });
});

describe('applyRestoredAppState — appearance setters', () => {
  function recorder() {
    const seen: Array<[string, unknown[]]> = [];
    const record =
      (name: string) =>
      (...args: unknown[]) => {
        seen.push([name, args]);
      };
    const actions: AppStateActions = {
      setTheme: record('setTheme'),
      setZoom: record('setZoom'),
      setPan: record('setPan'),
      setGridEnabled: record('setGridEnabled'),
      setGridSize: record('setGridSize'),
      setCurrentStrokeColor: record('setCurrentStrokeColor'),
      setCurrentBackgroundColor: record('setCurrentBackgroundColor'),
      setCurrentStrokeWidth: record('setCurrentStrokeWidth'),
      setCurrentRoughness: record('setCurrentRoughness'),
      setCurrentStrokeStyle: record('setCurrentStrokeStyle'),
      setCurrentFillStyle: record('setCurrentFillStyle'),
      setActiveTool: record('setActiveTool'),
      setCanvasBackground: record('setCanvasBackground'),
    };
    return { seen, actions };
  }

  const appearance: RestoredAppState = {
    currentStrokeColor: '#6965db',
    currentBackgroundColor: '#FAFAF7',
    currentStrokeWidth: 4,
    currentRoughness: 1.5,
    currentStrokeStyle: 'dotted',
    currentFillStyle: 'cross-hatch',
    activeTool: 'diamond',
  };

  it('calls every appearance setter exactly once with the restored value', () => {
    const { seen, actions } = recorder();
    applyRestoredAppState(appearance, actions);

    expect(seen).toEqual([
      ['setCurrentStrokeColor', ['#6965db']],
      ['setCurrentBackgroundColor', ['#FAFAF7']],
      ['setCurrentStrokeWidth', [4]],
      ['setCurrentRoughness', [1.5]],
      ['setCurrentStrokeStyle', ['dotted']],
      ['setCurrentFillStyle', ['cross-hatch']],
      ['setActiveTool', ['diamond']],
    ]);
  });

  it('calls the grid and zoom setters the appearance set does not carry', () => {
    const { seen, actions } = recorder();
    applyRestoredAppState({ ...appearance, zoom: 2, gridEnabled: true, gridSize: 20 }, actions);

    expect(seen.map(([name]) => name)).toEqual([
      'setZoom',
      'setGridEnabled',
      'setGridSize',
      'setCurrentStrokeColor',
      'setCurrentBackgroundColor',
      'setCurrentStrokeWidth',
      'setCurrentRoughness',
      'setCurrentStrokeStyle',
      'setCurrentFillStyle',
      'setActiveTool',
    ]);
  });

  it('leaves a zero width and roughness alone, but accepts them from restore', () => {
    const { seen, actions } = recorder();
    applyRestoredAppState({ currentStrokeWidth: 0, currentRoughness: 0 }, actions);
    expect(seen).toEqual([
      ['setCurrentStrokeWidth', [0]],
      ['setCurrentRoughness', [0]],
    ]);

    const empty = recorder();
    applyRestoredAppState({}, empty.actions);
    expect(empty.seen).toEqual([]);
  });

  it('ignores an empty colour string even though restoreAppState keeps it', () => {
    expect(restoreAppState({ currentStrokeColor: '' })).toEqual({ currentStrokeColor: '' });
    const { seen, actions } = recorder();
    applyRestoredAppState({ currentStrokeColor: '' }, actions);
    expect(seen).toEqual([]);
  });

  it('tolerates a caller that supplied no setters at all', () => {
    expect(() => applyRestoredAppState(appearance, {})).not.toThrow();
  });
});

describe('isHexColor', () => {
  it('accepts 3-to-8 digit hex and nothing longer', () => {
    expect(isHexColor('#fff')).toBe(true);
    expect(isHexColor('#6965db')).toBe(true);
    expect(isHexColor('#6965dbff')).toBe(true);
    expect(isHexColor('#6965dbffff')).toBe(false);
    expect(isHexColor('red')).toBe(false);
    expect(isHexColor('#gg0000')).toBe(false);
  });
});

describe('restoreElements — hostile input', () => {
  function unreadableElement(): unknown {
    return {
      id: 'boom',
      get type(): never {
        throw new Error('unreadable element type');
      },
    };
  }

  it('keeps the readable elements and drops the one that throws', () => {
    const out = restoreElements([rect('a', { fractionalIndex: 'a0' }), unreadableElement()]);
    expect(out.map(e => e.id)).toEqual(['a']);
  });

  it('treats a non-array payload as an empty scene', () => {
    expect(restoreElements(undefined)).toEqual([]);
    expect(restoreElements('nope')).toEqual([]);
    expect(restoreElements({ 0: rect('a'), length: 1 })).toEqual([]);
  });
});

describe('serializeScene', () => {
  it('round-trips a scene through JSON', () => {
    const elements = [rect('b', { fractionalIndex: 'a1' }), rect('a', { fractionalIndex: 'a0' })];
    const restored = restoreElements(JSON.parse(serializeScene(elements)));

    expect(restored.map(e => e.id)).toEqual(['a', 'b']);
    expect(JSON.parse(serializeScene(elements))).toEqual(elements);
    expect(serializeScene([])).toBe('[]');
  });
});

describe('restoredSceneMap', () => {
  it('keys every restored element by id', () => {
    const elements = restoreElements([rect('a', { fractionalIndex: 'a0' }), rect('b')]);
    const map = restoredSceneMap(elements);

    expect(map).toBeInstanceOf(Map);
    expect([...map.keys()]).toEqual(elements.map(e => e.id));
    expect(map.get('a')).toEqual(elements.find(e => e.id === 'a'));
    expect(restoredSceneMap([]).size).toBe(0);
  });
});

describe('reconcileScene — stale adds', () => {
  it('refuses a stale add for an id already present locally', () => {
    const local = rect('e', { version: 3, versionNonce: 10 });
    const stale = rect('e', { version: 2, versionNonce: 1 });

    const refused = reconcileScene({
      localById: new Map([['e', local]]),
      added: [stale],
      updated: [],
      deleted: [],
    });
    expect(refused.changed).toBe(false);
    expect(refused.nextById.get('e')).toBe(local);
    expect(refused.appliedDeleted).toEqual([]);

    const accepted = reconcileScene({
      localById: new Map([['e', local]]),
      added: [rect('e', { version: 4, versionNonce: 1 })],
      updated: [],
      deleted: [],
    });
    expect(accepted.changed).toBe(true);
    expect(accepted.nextById.get('e')!.version).toBe(4);
  });

  it('records a delete for an id that was never present', () => {
    const out = reconcileScene({
      localById: new Map(),
      added: [],
      updated: [],
      deleted: ['never-existed'],
    });
    expect(out.appliedDeleted).toEqual(['never-existed']);
    expect(out.changed).toBe(false);
    expect(out.nextById.size).toBe(0);
  });

  it('leaves the input map untouched', () => {
    const localById = new Map([['e', rect('e')]]);
    const before = localById.get('e');
    reconcileScene({
      localById,
      added: [rect('f')],
      updated: [],
      deleted: ['e'],
    });
    expect(localById.get('e')).toBe(before);
    expect(localById.has('f')).toBe(false);
  });

  it('skips the delete loop entirely for an empty delete list', () => {
    const isLocked = vi.fn(() => false);
    const out = reconcileScene({
      localById: new Map([['e', rect('e')]]),
      added: [],
      updated: [],
      deleted: [],
      isLocked,
    });
    expect(out.appliedDeleted).toEqual([]);
    expect(isLocked).not.toHaveBeenCalled();
  });
});
