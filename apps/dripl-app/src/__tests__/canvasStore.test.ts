import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { createCopies } from '@/lib/canvas/insert-copies';
import { CanvasContentSchema } from '@dripl/common';
import type { DriplElement } from '@dripl/common';

function element(id: string, x: number, width = 100): DriplElement {
  return {
    id,
    type: 'rectangle',
    x,
    y: 40,
    width,
    height: 60,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
  };
}

describe('canvas arrangement actions', () => {
  beforeEach(() => {
    useCanvasStore.setState({
      elements: [],
      elementsById: new Map(),
      selectedIds: new Set(),
      past: [],
      future: [],
      spatialVersion: 0,
      spatialChangedIds: [],
      spatialChangedIdsVersion: 0,
    });
  });

  it('preserves inner groups when grouping and ungrouping an outer group', () => {
    const store = useCanvasStore.getState();
    store.setElements([element('a', 0), element('b', 200), element('c', 400)], {
      skipHistory: true,
    });
    store.groupElements(['a', 'b']);
    const inner = useCanvasStore.getState().elementsById.get('a')!.groupId;
    store.groupElements(['a', 'c']);
    const nested = useCanvasStore.getState();
    const outer = nested.elementsById.get('a')!.groupId;
    expect(outer).not.toBe(inner);
    expect(nested.elementsById.get('b')!.groupIds).toEqual([inner, outer]);
    expect(nested.elementsById.get('c')!.groupIds).toEqual([outer]);
    store.ungroupElements(['a']);
    expect(useCanvasStore.getState().elementsById.get('b')!.groupId).toBe(inner);
    expect(useCanvasStore.getState().elementsById.get('c')!.groupId).toBeUndefined();
    store.undo();
    expect(useCanvasStore.getState().elementsById.get('b')!.groupIds).toEqual([inner, outer]);
  });

  it('remaps nested ancestry on duplication and round trips through the scene schema', () => {
    const originals = [
      { ...element('a', 0), groupId: 'outer', groupIds: ['inner', 'outer'] },
      { ...element('b', 100), groupId: 'outer', groupIds: ['inner', 'outer'] },
      { ...element('c', 200), groupId: 'outer', groupIds: ['outer'] },
    ];
    const copies = createCopies(originals, 50, 0);
    expect(copies[0]!.groupIds).toEqual(copies[1]!.groupIds);
    expect(copies[2]!.groupIds).toEqual([copies[0]!.groupId]);
    expect(copies[0]!.groupIds).not.toContain('inner');
    expect(copies[0]!.groupId).not.toBe('outer');
    const restored = CanvasContentSchema.parse(JSON.parse(JSON.stringify(copies)));
    expect(restored.map(item => item.groupIds)).toEqual(copies.map(item => item.groupIds));
  });

  it('batches transient updates into one array and spatial revision', () => {
    useCanvasStore
      .getState()
      .setElements([element('a', 0), element('b', 200)], { skipHistory: true });
    const before = useCanvasStore.getState();
    const beforeArray = before.elements;
    const beforeVersion = before.spatialVersion;

    before.updateElementsTransient(
      new Map([
        ['a', { x: 25 }],
        ['b', { x: 225 }],
      ])
    );

    const after = useCanvasStore.getState();
    expect(after.elements).not.toBe(beforeArray);
    expect(after.elements.map(item => item.x)).toEqual([25, 225]);
    expect(after.elementsById.get('a')?.version).toBe(2);
    expect(after.elementsById.get('b')?.version).toBe(2);
    expect(after.spatialVersion).toBe(beforeVersion + 1);
  });

  it('bumps the element version on a transient update that only changes points', () => {
    const line = {
      ...element('l', 0),
      type: 'line' as const,
      width: 100,
      height: 100,
      points: [
        { x: 0, y: 0, pressure: 1 },
        { x: 100, y: 100, pressure: 1 },
      ],
    };
    useCanvasStore.getState().setElements([line], { skipHistory: true });
    const before = useCanvasStore.getState().elementsById.get('l')!;

    useCanvasStore.getState().updateElementsTransient(
      new Map([
        [
          'l',
          {
            points: [
              { x: 0, y: 0, pressure: 1 },
              { x: 100, y: 20, pressure: 1 },
            ],
          } as never,
        ],
      ])
    );

    const after = useCanvasStore.getState().elementsById.get('l')!;
    expect(after.x).toBe(before.x);
    expect(after.width).toBe(before.width);
    expect(after.version ?? 0).toBeGreaterThan(before.version ?? 0);
  });

  it('merges hints across consecutive transient updates', () => {
    useCanvasStore
      .getState()
      .setElements([element('a', 0), element('b', 200)], { skipHistory: true });
    useCanvasStore.getState().updateElementTransient('a', { x: 10 });
    useCanvasStore.getState().updateElementTransient('b', { x: 210 });

    const state = useCanvasStore.getState();
    expect(state.spatialChangedIds).toEqual(['a', 'b']);
    expect(state.spatialChangedIdsVersion).toBe(state.spatialVersion);
  });

  it('aligns multiple elements to their shared bounds in one history entry', () => {
    useCanvasStore
      .getState()
      .setElements([element('a', 0), element('b', 220, 60)], { skipHistory: true });
    useCanvasStore.getState().clearHistory();
    useCanvasStore.getState().setSelectedIds(new Set(['a', 'b']));
    useCanvasStore.getState().alignElements('left');

    const state = useCanvasStore.getState();
    expect(state.elements.find(item => item.id === 'a')?.x).toBe(0);
    expect(state.elements.find(item => item.id === 'b')?.x).toBe(0);
    expect(state.past).toHaveLength(1);
    expect(state.elements.find(item => item.id === 'a')?.version).toBe(1);
    expect(state.elements.find(item => item.id === 'b')?.version).toBe(2);
  });

  it('distributes three elements with equal gaps', () => {
    useCanvasStore
      .getState()
      .setElements([element('a', 0, 20), element('b', 100, 20), element('c', 300, 20)], {
        skipHistory: true,
      });
    useCanvasStore.getState().clearHistory();
    useCanvasStore.getState().setSelectedIds(new Set(['a', 'b', 'c']));
    useCanvasStore.getState().distributeElements('horizontal');

    const positions = useCanvasStore
      .getState()
      .elements.map(item => item.x)
      .sort((a, b) => a - b);
    expect(positions).toEqual([0, 150, 300]);
  });

  it('aligns a grouped selection as a unit and excludes a peer-locked group', () => {
    const store = useCanvasStore.getState();
    store.setElements(
      [
        element('anchor', 0),
        { ...element('g1', 200), groupId: 'group' },
        { ...element('g2', 340), groupId: 'group' },
        { ...element('l1', 500), groupId: 'locked-group' },
        { ...element('l2', 640), groupId: 'locked-group' },
      ],
      { skipHistory: true }
    );
    useCanvasStore.setState({ elementLocks: new Map([['l2', 'peer']]), userId: 'local' });
    store.setSelectedIds(new Set(['anchor', 'g1', 'l1']));
    store.alignElements('left');
    const byId = useCanvasStore.getState().elementsById;
    expect(byId.get('g1')?.x).toBe(0);
    expect(byId.get('g2')?.x).toBe(140);
    expect(byId.get('l1')?.x).toBe(500);
    expect(byId.get('l2')?.x).toBe(640);
    expect(useCanvasStore.getState().past).toHaveLength(1);
    store.undo();
    expect(useCanvasStore.getState().elementsById.get('g1')?.x).toBe(200);
    useCanvasStore.setState({ elementLocks: new Map(), userId: null });
  });
});
