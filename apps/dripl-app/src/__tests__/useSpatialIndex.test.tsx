import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { useSpatialIndex, type SpatialIndexState } from '@/hooks/canvas/useSpatialIndex';
import type { Viewport } from '@/utils/canvas-coordinates';

const VIEWPORT: Viewport = { x: 0, y: 0, width: 1000, height: 800, zoom: 1 };

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function rect(id: string, x: number, y: number, order = 0, isDeleted = false): DriplElement {
  return {
    id,
    type: 'rectangle',
    x,
    y,
    width: 100,
    height: 80,
    strokeColor: '#000000',
    backgroundColor: '#ffffff',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    isDeleted,
    fractionalIndex: `a${String(order).padStart(3, '0')}`,
  } as DriplElement;
}

function grid(count: number): DriplElement[] {
  return Array.from({ length: count }, (_, i) => rect(`e-${i}`, i * 200, 0, i));
}

function probe(x: number, y: number, size = 1): Box {
  return {
    minX: x - size / 2,
    minY: y - size / 2,
    maxX: x + size / 2,
    maxY: y + size / 2,
  };
}

function idsIn(index: SpatialIndexState, area: Box): string[] {
  return index.tree
    .search(area)
    .map(item => item.id)
    .sort();
}

function idsAt(index: SpatialIndexState, x: number, y: number): string[] {
  return idsIn(index, probe(x, y));
}

function storeElements(elements: DriplElement[]) {
  useCanvasStore.getState().setElements(elements, { skipHistory: true });
}

function mount(viewport: Viewport = VIEWPORT) {
  const hook = renderHook(
    (props: { viewport: Viewport }) =>
      useSpatialIndex(
        useCanvasStore(state => state.elements),
        props.viewport
      ),
    { initialProps: { viewport } }
  );
  return {
    index: () => hook.result.current.spatialIndex,
    visible: () => hook.result.current.visibleElements,
    commit(next: DriplElement[]) {
      act(() => {
        storeElements(next);
      });
    },
    setViewport(viewport: Viewport) {
      act(() => {
        hook.rerender({ viewport });
      });
    },
    rerenderUnchanged() {
      act(() => {
        hook.rerender({ viewport: { ...viewport } });
      });
    },
  };
}

beforeEach(() => {
  useCanvasStore.setState({
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    elementLocks: new Map(),
    past: [],
    future: [],
    spatialVersion: 0,
    spatialChangedIds: [],
    spatialChangedIdsVersion: 0,
  });
});

describe('useSpatialIndex tree membership', () => {
  it('finds an element queried inside its bounds and misses it outside', () => {
    const target = rect('a', 200, 300);
    const { commit, index } = mount();
    commit([target]);

    expect(idsAt(index(), 200, 300)).toEqual(['a']);
    expect(idsAt(index(), 250, 330)).toEqual(['a']);
    expect(idsAt(index(), 200, 385)).not.toContain('a');
    expect(idsAt(index(), 305, 340)).not.toContain('a');
    expect(idsAt(index(), 195, 340)).not.toContain('a');
    expect(idsAt(index(), 250, 295)).not.toContain('a');
    expect(idsAt(index(), 0, 0)).not.toContain('a');
  });

  it('keeps overlapping elements separable — a query returns every box it covers', () => {
    const { commit, index } = mount();
    commit([rect('under', 100, 100, 0), rect('over', 150, 150, 1)]);

    expect(idsAt(index(), 160, 160)).toEqual(['over', 'under']);
  });

  it('indexes an element added to an existing scene', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    expect(idsAt(index(), 1800, 40)).toEqual([]);

    commit([...before, rect('new', 1800, 0, 8)]);

    expect(idsAt(index(), 1800, 40)).toContain('new');
    expect(index().elementIds.has('new')).toBe(true);
  });

  it('stops finding a removed element', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    expect(idsAt(index(), 600, 40)).toEqual(['e-3']);

    commit(before.filter(el => el.id !== 'e-3'));

    expect(idsAt(index(), 600, 40)).toEqual([]);
    expect(idsIn(index(), probe(-5000, -5000, 10000))).not.toContain('e-3');
  });

  it('drops a removed element from the index bookkeeping', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    expect(index().elementIds.has('e-3')).toBe(true);

    commit(before.filter(el => el.id !== 'e-3'));

    expect(index().elementIds.has('e-3')).toBe(false);
    expect(index().byId.has('e-3')).toBe(false);
    expect(index().order.has('e-3')).toBe(false);
    expect([...index().order.keys()]).toEqual(['e-0', 'e-1', 'e-2', 'e-4', 'e-5', 'e-6', 'e-7']);
  });

  it('finds a moved element at its new bounds', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    expect(idsAt(index(), 600, 40)).toEqual(['e-3']);

    commit(before.map(el => (el.id === 'e-3' ? rect('e-3', 800, 500, 3) : el)));

    expect(idsAt(index(), 800, 500)).toEqual(['e-3']);
    expect(index().byId.get('e-3')).toMatchObject({ x: 800, y: 500 });
  });

  it('forgets the old bounds of a moved element', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    expect(idsAt(index(), 600, 40)).toEqual(['e-3']);

    commit(before.map(el => (el.id === 'e-3' ? rect('e-3', 800, 500, 3) : el)));

    expect(idsAt(index(), 600, 40)).toEqual([]);
    expect(idsIn(index(), probe(550, 0, 200))).not.toContain('e-3');
  });

  it('re-indexes a points-only change from a remote delta or undo', () => {
    const arrow = {
      ...rect('a', 0, 0),
      type: 'arrow',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    } as unknown as DriplElement;
    const { commit, index } = mount();
    commit([arrow]);
    expect(idsAt(index(), 5, 0)).toEqual(['a']);

    const moved = {
      ...arrow,
      points: [
        { x: 500, y: 500 },
        { x: 510, y: 500 },
      ],
      version: 2,
    } as unknown as DriplElement;
    commit([moved]);

    expect(idsAt(index(), 505, 500)).toEqual(['a']);
    expect(idsAt(index(), 5, 0)).toEqual([]);
  });

  it('re-indexes a transient drag at its current position', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);

    act(() => {
      useCanvasStore.getState().updateElementTransient('e-3', { x: 900, y: 600 });
    });

    expect(idsAt(index(), 900, 600)).toEqual(['e-3']);
    expect(index().byId.get('e-3')).toMatchObject({ x: 900, y: 600 });
  });

  it('drops the pre-drag box of a transient gesture', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);

    act(() => {
      useCanvasStore.getState().updateElementTransient('e-3', { x: 900, y: 600 });
    });

    expect(idsAt(index(), 600, 40)).toEqual([]);
  });

  it('keeps untouched elements out of the reindex when a hint names several ids', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    const e2Before = index()
      .tree.all()
      .find(item => item.id === 'e-2')!;

    act(() => {
      useCanvasStore.getState().updateElementTransient('e-3', { x: 900, y: 600 });
    });
    act(() => {
      useCanvasStore.getState().updateElementTransient('e-5', { y: 400 });
    });

    expect(index().byId.get('e-5')).toMatchObject({ y: 400 });
    expect(idsAt(index(), 1000, 400)).toEqual(['e-5']);
    const e2Boxes = index()
      .tree.all()
      .filter(item => item.id === 'e-2');
    expect(e2Boxes).toHaveLength(1);
    expect(e2Boxes[0]).toMatchObject({ minX: e2Before.minX, minY: e2Before.minY });
  });

  it('removes the right box when two elements share identical bounds', () => {
    const { commit, index } = mount();
    const twinA = rect('twin-a', 300, 0, 0);
    const twinB = rect('twin-b', 300, 0, 1);
    commit([twinA, twinB]);
    expect(
      index()
        .tree.all()
        .map(i => i.id)
        .sort()
    ).toEqual(['twin-a', 'twin-b']);

    const second = index().tree.all()[1]!.id;
    const survivor = second === 'twin-a' ? twinA : twinB;
    commit([survivor]);

    expect(
      index()
        .tree.all()
        .map(i => i.id)
    ).toEqual([survivor.id]);
  });

  it('holds exactly one tree box per element as elements are added', () => {
    const before = grid(8);
    const { commit, index } = mount();
    commit(before);
    commit([...before, rect('new', 1800, 0, 8)]);

    const ids = index()
      .tree.all()
      .map(item => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(9);
  });

  it('bulk rebuild and incremental inserts answer identical queries', () => {
    const scene = grid(8);
    const incremental = mount();
    incremental.commit(scene.slice(0, 4));
    for (let n = 5; n <= scene.length; n++) {
      incremental.commit(scene.slice(0, n));
    }

    const rebuilt = mount();
    rebuilt.commit(scene);

    const probes = [
      probe(-100, -100, 200),
      probe(0, 0),
      probe(300, 40),
      probe(600, 40, 120),
      probe(1400, 0, 200),
      probe(-5000, -5000, 10000),
    ];
    for (const area of probes) {
      expect(idsIn(incremental.index(), area)).toEqual(idsIn(rebuilt.index(), area));
    }
    expect(incremental.index().elementIds).toEqual(rebuilt.index().elementIds);
    expect([...incremental.index().order.entries()]).toEqual([...rebuilt.index().order.entries()]);
  });
});

describe('useSpatialIndex viewport culling', () => {
  it('answers every query with an empty list on an empty scene', () => {
    const { index, visible } = mount();

    expect(idsIn(index(), probe(0, 0))).toEqual([]);
    expect(idsAt(index(), -1e6, -1e6)).toEqual([]);
    expect(idsIn(index(), probe(-1e6, -1e6, 2e6))).toEqual([]);
    expect(visible()).toEqual([]);
  });

  it('culls every element when the viewport contains none of them', () => {
    const { commit, index, visible, setViewport } = mount();
    commit(grid(4));
    expect(visible().length).toBe(4);

    setViewport({ ...VIEWPORT, x: -5000 });

    expect(idsIn(index(), probe(-5000, 0, 2000))).toEqual([]);
    expect(visible()).toEqual([]);
  });

  it('returns only the elements inside the viewport, in scene order', () => {
    const xs = [0, 2200, 200, 2000, 400, 1800, 600, 1600, 800, 1400, 1000, 1200];
    const alternating = xs.map((x, i) => rect(`e-${i}`, x, 0, i));
    const sceneOrder = alternating.map(el => el.id);

    const { commit, visible, index } = mount({ ...VIEWPORT, width: 3000 });
    commit(alternating);

    expect(visible().map(el => el.id)).toEqual(sceneOrder);
    const traversal = index()
      .tree.search({ minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 })
      .map(item => item.id);
    expect(traversal).not.toEqual(sceneOrder);
  });

  it('culls to a viewport subset without reordering what remains', () => {
    const scene = [rect('back', 10, 10, 0), rect('mid', 1000, 10, 1), rect('front', 2000, 10, 2)];
    const { commit, visible, setViewport } = mount();
    commit(scene);

    expect(visible().map(el => el.id)).toEqual(['back', 'mid']);

    setViewport({ ...VIEWPORT, x: -1100 });

    expect(visible().map(el => el.id)).toEqual(['mid', 'front']);
  });

  it('reuses the visible array when the scene and viewport are unchanged', () => {
    const { commit, visible, rerenderUnchanged } = mount();
    commit(grid(6));
    const first = visible();
    expect(first.length).toBeGreaterThan(1);

    rerenderUnchanged();

    expect(visible()).toBe(first);
  });

  it('omits tombstoned elements from the visible set', () => {
    const { commit, visible } = mount();
    commit([rect('live', 10, 10, 0), rect('gone', 200, 10, 1, true)]);

    expect(visible().map(el => el.id)).toEqual(['live']);
  });
});
