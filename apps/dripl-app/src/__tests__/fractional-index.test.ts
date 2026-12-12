import { useCanvasStore } from '@/lib/store';
import { describe, it, expect } from 'vitest';
import { generateKeyBetween } from 'fractional-indexing';
import type { DriplElement } from '@dripl/common';
import {
  sortElementsByZIndex,
  bringToFront,
  sendToBack,
  bringForward,
  sendBackward,
} from '../../utils/zIndexUtils';

function el(id: string, fractionalIndex?: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    fractionalIndex,
  } as DriplElement;
}

function generateIndexes(n: number): string[] {
  const indexes: string[] = [];
  for (let i = 0; i < n; i++) {
    indexes.push(generateKeyBetween(indexes[i - 1] ?? null, null));
  }
  return indexes;
}

describe('fractional index sorting', () => {
  it('sorts elements by fractional index lexicographically', () => {
    const indexes = generateIndexes(3);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const i2 = indexes[2]!;
    const elements = [el('c', i2), el('a', i0), el('b', i1)];
    const sorted = sortElementsByZIndex(elements);
    expect(sorted.map(e => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('puts elements without fractionalIndex first', () => {
    const indexes = generateIndexes(2);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const elements = [el('b', i1), el('a'), el('c', i0)];
    const sorted = sortElementsByZIndex(elements);
    expect(sorted.map(e => e.id)).toEqual(['a', 'c', 'b']);
  });

  it('handles empty array', () => {
    expect(sortElementsByZIndex([])).toEqual([]);
  });

  it('handles single element', () => {
    const indexes = generateIndexes(1);
    const i0 = indexes[0]!;
    const elements = [el('a', i0)];
    expect(sortElementsByZIndex(elements).map(e => e.id)).toEqual(['a']);
  });
});

describe('bringToFront', () => {
  it('moves element to highest fractional index', () => {
    const indexes = generateIndexes(3);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const i2 = indexes[2]!;
    const elements = [el('a', i0), el('b', i1), el('c', i2)];
    const result = bringToFront(elements[1]!, elements);
    expect(result.fractionalIndex).toBeDefined();
    expect(result.fractionalIndex! > i2).toBe(true);
  });

  it('does not change if already at front', () => {
    const indexes = generateIndexes(2);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const elements = [el('a', i0), el('b', i1)];
    const result = bringToFront(elements[1]!, elements);
    expect(result.fractionalIndex).toBeDefined();
    const sorted = sortElementsByZIndex([elements[0]!, result]);
    expect(sorted[sorted.length - 1]!.id).toBe('b');
  });
});

describe('sendToBack', () => {
  it('moves element to lowest fractional index', () => {
    const indexes = generateIndexes(3);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const i2 = indexes[2]!;
    const elements = [el('a', i0), el('b', i1), el('c', i2)];
    const result = sendToBack(elements[2]!, elements);
    expect(result.fractionalIndex).toBeDefined();
    expect(result.fractionalIndex! < i0).toBe(true);
  });
});

describe('bringForward', () => {
  it('moves element one position forward in sorted order', () => {
    const indexes = generateIndexes(3);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const i2 = indexes[2]!;
    const elements = [el('a', i0), el('b', i1), el('c', i2)];
    const result = bringForward(elements[0]!, elements);
    expect(result.fractionalIndex).toBeDefined();
    expect(result.fractionalIndex! > i0).toBe(true);
    const after = sortElementsByZIndex([
      { ...elements[0]!, fractionalIndex: result.fractionalIndex },
      elements[1]!,
      elements[2]!,
    ]);
    expect(after.map(e => e.id)).toEqual(['b', 'a', 'c']);
  });

  it('does not change if already at front', () => {
    const indexes = generateIndexes(2);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const elements = [el('a', i0), el('b', i1)];
    const result = bringForward(elements[1]!, elements);
    expect(result.fractionalIndex).toBe(i1);
  });
});

describe('sendBackward', () => {
  it('moves element one position backward in sorted order', () => {
    const indexes = generateIndexes(3);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const i2 = indexes[2]!;
    const elements = [el('a', i0), el('b', i1), el('c', i2)];
    const result = sendBackward(elements[2]!, elements);
    expect(result.fractionalIndex).toBeDefined();
    expect(result.fractionalIndex! < i2).toBe(true);
    const after = sortElementsByZIndex([
      elements[0]!,
      elements[1]!,
      { ...elements[2]!, fractionalIndex: result.fractionalIndex },
    ]);
    expect(after.map(e => e.id)).toEqual(['a', 'c', 'b']);
  });

  it('does not change if already at back', () => {
    const indexes = generateIndexes(2);
    const i0 = indexes[0]!;
    const i1 = indexes[1]!;
    const elements = [el('a', i0), el('b', i1)];
    const result = sendBackward(elements[0]!, elements);
    expect(result.fractionalIndex).toBe(i0);
  });
});

describe('generateKeyBetween', () => {
  it('generates a key between two nulls', () => {
    const key = generateKeyBetween(null, null);
    expect(typeof key).toBe('string');
    expect(key.length).toBeGreaterThan(0);
  });

  it('generates a key between two existing keys', () => {
    const [a, b] = generateIndexes(2);
    const key = generateKeyBetween(a!, b!);
    expect(key > a!).toBe(true);
    expect(key < b!).toBe(true);
  });

  it('generates a key after an existing key', () => {
    const [a] = generateIndexes(1);
    const key = generateKeyBetween(a!, null);
    expect(key > a!).toBe(true);
  });

  it('generates a key before an existing key', () => {
    const [a] = generateIndexes(1);
    const key = generateKeyBetween(null, a!);
    expect(key < a!).toBe(true);
  });

  it('generates many keys between two keys without overflow', () => {
    let a = generateKeyBetween(null, null);
    const b = generateKeyBetween(a, null);
    for (let i = 0; i < 100; i++) {
      const mid = generateKeyBetween(a, b);
      expect(mid > a).toBe(true);
      expect(mid < b).toBe(true);
      a = mid;
    }
  });
});

it('moves selected layers as an ordered group with unique keys', () => {
  const state = useCanvasStore.getState();
  const elements: DriplElement[] = ['a', 'b', 'c', 'd'].map((id, i) => ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    fractionalIndex: `a${i}`,
  }));
  state.setReadOnly(false);
  state.setElements(elements, { skipHistory: true });
  const orderedIds = () => useCanvasStore.getState().elements.map(element => element.id);

  state.bringForward(['a', 'b']);
  expect(orderedIds()).toEqual(['c', 'a', 'b', 'd']);
  state.bringToFront(['a', 'b']);
  expect(orderedIds()).toEqual(['c', 'd', 'a', 'b']);
  state.sendToBack(['a', 'b']);
  expect(orderedIds()).toEqual(['a', 'b', 'c', 'd']);
  const keys = useCanvasStore.getState().elements.map(element => element.fractionalIndex);
  expect(new Set(keys).size).toBe(keys.length);
});

describe('canvas layer units', () => {
  const store = useCanvasStore.getState();

  function seed(layers: Array<[id: string, overrides?: Partial<DriplElement>]>) {
    store.setReadOnly(false);
    store.clearElementLocks();
    store.setElements(
      layers.map(
        ([id, overrides], index) => ({ ...el(id, `a${index}`), ...overrides }) as DriplElement
      ),
      { skipHistory: true }
    );
  }

  const drawOrder = () => useCanvasStore.getState().elements.map(element => element.id);

  it('steps across a complete group and lets an individual group member move the group', () => {
    seed([['before'], ['a', { groupId: 'group' }], ['b', { groupId: 'group' }], ['after']]);
    const originallyGrouped = useCanvasStore.getState().elementsById.get('a');

    store.bringForward(['before']);
    expect(drawOrder()).toEqual(['a', 'b', 'before', 'after']);
    expect(useCanvasStore.getState().elementsById.get('a')).toBe(originallyGrouped);

    store.bringToFront(['b']);
    expect(drawOrder()).toEqual(['before', 'after', 'a', 'b']);
    store.undo();
    expect(drawOrder()).toEqual(['a', 'b', 'before', 'after']);
  });

  it('reorders selected children within their own frames and moves a complete frame', () => {
    seed([
      ['frame-a', { type: 'frame' }],
      ['a1', { frameId: 'frame-a' }],
      ['a2', { frameId: 'frame-a' }],
      ['outside'],
      ['frame-b', { type: 'frame' }],
      ['b1', { groupId: 'frame-frame-b' }],
      ['b2', { groupId: 'frame-frame-b' }],
    ]);

    store.bringToFront(['a1', 'b1']);
    expect(drawOrder()).toEqual(['frame-a', 'a2', 'a1', 'outside', 'frame-b', 'b2', 'b1']);

    store.bringForward(['frame-a', 'a1', 'a2']);
    expect(drawOrder()).toEqual(['outside', 'frame-a', 'a2', 'a1', 'frame-b', 'b2', 'b1']);
  });

  it('keeps a bound text label with its container and leaves other layers untouched', () => {
    seed([
      ['container', { version: 3 }],
      ['outside'],
      ['label', { type: 'text', containerId: 'container', text: 'Label' }],
      ['top'],
    ]);
    const outside = useCanvasStore.getState().elementsById.get('outside');

    store.bringToFront(['label']);
    expect(drawOrder()).toEqual(['outside', 'top', 'container', 'label']);
    expect(useCanvasStore.getState().elementsById.get('outside')).toBe(outside);
    expect(useCanvasStore.getState().elementsById.get('container')?.version).toBe(4);
  });

  it('leaves a peer-locked group intact and makes no history entry in read-only mode', () => {
    seed([['a', { groupId: 'group' }], ['b', { groupId: 'group' }], ['outside']]);
    store.setElementLock('b', 'collaborator');
    const initial = useCanvasStore.getState();
    store.bringToFront(['a']);
    expect(useCanvasStore.getState()).toBe(initial);
    store.clearElementLocks();

    store.setReadOnly(true);
    const readOnly = useCanvasStore.getState();
    store.bringToFront(['a']);
    expect(useCanvasStore.getState()).toBe(readOnly);
    store.setReadOnly(false);
  });
});
