import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import RBush from 'rbush';
import { useCanvasStore } from '@/lib/store';
import { getElementBounds } from '@dripl/math/intersection';
import { useCanvasPointerEvents } from '@/hooks/canvas/useCanvasPointerEvents';
import type { ActiveTool } from '@/lib/store';
import type { DriplElement } from '@dripl/common';

import * as imageTools from '@/utils/tools/image';

let uploadSpy: MockInstance<typeof imageTools.uploadImageToServer>;
let loadSpy: MockInstance<typeof imageTools.loadImage>;

interface Fixture {
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

function element(id: string, fixture: Fixture): DriplElement {
  return {
    id,
    x: fixture.x ?? 0,
    y: fixture.y ?? 0,
    width: fixture.width ?? 100,
    height: fixture.height ?? 80,
    strokeColor: '#000000',
    backgroundColor: '#ffffff',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    ...fixture,
    type: fixture.type ?? 'rectangle',
  } as unknown as DriplElement;
}

function rect(id: string, x: number, y: number, extra: Fixture = {}): DriplElement {
  return element(id, { ...extra, type: 'rectangle', x, y });
}

function arrow(id: string, x: number, y: number, extra: Fixture = {}): DriplElement {
  return element(id, {
    ...extra,
    type: 'arrow',
    x,
    y,
    width: 100,
    height: 0,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
  });
}

function text(id: string, x: number, y: number, extra: Fixture = {}): DriplElement {
  return element(id, {
    ...extra,
    type: 'text',
    x,
    y,
    width: 60,
    height: 20,
    text: 'hi',
    fontSize: 16,
    fontFamily: 'sans-serif',
  });
}

function seed(elements: DriplElement[], extra: Record<string, unknown> = {}) {
  useCanvasStore.setState({
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    past: [],
    future: [],
    gestureHistory: null,
    activeTool: 'select',
    isDrawing: false,
    isDragging: false,
    isPanning: false,
    isResizing: false,
    isRotating: false,
    isEditingElementId: null,
    marqueeSelection: null,
    textInput: null,
    eraserPath: [],
    cursorPosition: null,
    elementLocks: new Map<string, string>(),
    userId: 'me',
    zoom: 1,
    panX: 0,
    panY: 0,
    gridEnabled: false,
    penMode: false,
    objectSnap: false,
    gridSize: 20,
    spatialVersion: 0,
    spatialChangedIds: [],
    spatialChangedIdsVersion: 0,
    draftElement: null,
    drawingLifecycle: 'idle',
    readOnly: false,
    ...extra,
  });
  useCanvasStore.getState().setElements(elements, { skipHistory: true });
}

function spatialIndexFor(elements: DriplElement[]) {
  const tree = new RBush<{ minX: number; minY: number; maxX: number; maxY: number; id: string }>();
  const byId = new Map<string, DriplElement>();
  elements.forEach(el => {
    const b = getElementBounds(el);
    tree.insert({ minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height, id: el.id });
    byId.set(el.id, el);
  });
  return { tree, byId };
}

function pointerEvent(
  x: number,
  y: number,
  extra: Record<string, unknown> = {}
): React.PointerEvent<HTMLCanvasElement> {
  const target = document.createElement('canvas');
  return {
    target,
    currentTarget: { setPointerCapture: vi.fn() },
    clientX: x,
    clientY: y,
    button: 0,
    buttons: 1,
    detail: 1,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    pointerId: 1,
    pointerType: 'mouse',
    pressure: 0.5,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...extra,
  } as unknown as React.PointerEvent<HTMLCanvasElement>;
}

interface Overrides {
  snapPointToGrid?: (point: { x: number; y: number }) => { x: number; y: number };
  elements?: DriplElement[];
  getElementAtPosition?: (x: number, y: number) => DriplElement | null;
  getElementsAtPosition?: (x: number, y: number) => DriplElement[];
  lockElementsForGesture?: ReturnType<typeof vi.fn<(ids: Iterable<string>) => void>>;
  unlockElement?: ReturnType<typeof vi.fn<(id: string) => void>>;
  unlockGestureElements?: ReturnType<typeof vi.fn<() => void>>;
  finishDrawing?: ReturnType<typeof vi.fn<() => DriplElement | null>>;
  applyFrameGrouping?: ReturnType<typeof vi.fn<(frame: DriplElement) => void>>;
  maybeRevertToSelectTool?: ReturnType<typeof vi.fn<(tool: ActiveTool) => void>>;
}

function setup(readOnly = false, overrides: Overrides = {}, reactStrictMode = false) {
  const elements = overrides.elements ?? [];
  seed(elements);
  const store = useCanvasStore.getState();
  const props = {
    readOnly,
    getCanvasCoordinates: (e: { clientX: number; clientY: number }) => ({
      x: e.clientX,
      y: e.clientY,
    }),
    snapPointToGrid: overrides.snapPointToGrid ?? (p => p),
    broadcastCursor: vi.fn(),
    addElement: store.addElement,
    getElementAtPosition: vi.fn(overrides.getElementAtPosition ?? (() => null)),
    getElementsAtPosition: vi.fn(overrides.getElementsAtPosition ?? (() => [])),
    updateElementTransient: store.updateElementTransient,
    updateElementsTransient: store.updateElementsTransient,
    updateElement: store.updateElement,
    pushHistory: store.pushHistory,
    lockElementsForGesture: overrides.lockElementsForGesture ?? vi.fn(),
    unlockElement: overrides.unlockElement ?? vi.fn(),
    unlockGestureElements: overrides.unlockGestureElements ?? vi.fn(),
    setEditingElementId: store.setEditingElementId,
    startDrawing: vi.fn(),
    updateDrawing: vi.fn(),
    setDrawingState: vi.fn(),
    maybeRevertToSelectTool: overrides.maybeRevertToSelectTool ?? vi.fn(),
    finishDrawing: overrides.finishDrawing ?? vi.fn(() => null),
    cancelDrawing: vi.fn(),
    applyFrameGrouping: overrides.applyFrameGrouping ?? vi.fn(),
    spatialIndex: spatialIndexFor(elements),
  };
  return { ...renderHook(() => useCanvasPointerEvents(props), { reactStrictMode }), props };
}

beforeEach(() => {
  uploadSpy = vi.spyOn(imageTools, 'uploadImageToServer');
  loadSpy = vi.spyOn(imageTools, 'loadImage');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('dragging an existing selection', () => {
  it('hits the raw pointer and snaps a selection as one unit without shifting the locked axis', () => {
    const elements = [rect('a', 103, 102), rect('b', 310, 109)];
    const { result, props } = setup(false, {
      elements,
      getElementsAtPosition: () => [elements[0]!],
      snapPointToGrid: ({ x, y }) => ({ x: Math.round(x / 20) * 20, y: Math.round(y / 20) * 20 }),
    });
    useCanvasStore.setState({ selectedIds: new Set(['a', 'b']), gridEnabled: true });
    const mods = { shiftKey: true };
    act(() => {
      result.current.handlePointerDown(pointerEvent(123, 127, mods));
      result.current.handlePointerMove(pointerEvent(174, 140, mods));
      result.current.handlePointerUp(pointerEvent(174, 140, mods));
    });
    expect(props.getElementsAtPosition).toHaveBeenCalledWith(123, 127);
    expect(useCanvasStore.getState().elements.map(el => [el.x, el.y])).toEqual([
      [160, 102],
      [367, 109],
    ]);
  });

  it('Alt-Shift drags a new group on one axis in one undo step', () => {
    const elements = [rect('a', 100, 100, { groupId: 'g' }), rect('b', 300, 100, { groupId: 'g' })];
    const { result } = setup(false, { elements, getElementsAtPosition: () => [elements[0]!] });
    useCanvasStore.setState({ selectedIds: new Set(['a', 'b']) });
    const mods = { altKey: true, shiftKey: true };
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120, mods));
      result.current.handlePointerMove(pointerEvent(121, 120, mods));
    });
    expect(useCanvasStore.getState().elements).toHaveLength(2);
    act(() => {
      result.current.handlePointerMove(pointerEvent(170, 140, mods));
      result.current.handlePointerMove(pointerEvent(190, 150, mods));
      result.current.handlePointerUp(pointerEvent(190, 150, mods));
    });
    const state = useCanvasStore.getState();
    expect(state.elements.map(el => [el.x, el.y])).toEqual([
      [100, 100],
      [300, 100],
      [170, 100],
      [370, 100],
    ]);
    const copies = state.elements.slice(2);
    expect(copies[0]!.groupId).toBeTruthy();
    expect(copies[0]!.groupId).not.toBe('g');
    expect(copies[1]!.groupId).toBe(copies[0]!.groupId);
    expect(state.selectedIds).toEqual(new Set(copies.map(el => el.id)));
    act(() => state.undo());
    expect(useCanvasStore.getState().elements.map(el => el.id)).toEqual(['a', 'b']);
    act(() => state.redo());
    expect(useCanvasStore.getState().elements.map(el => el.x)).toEqual([100, 300, 170, 370]);
  });

  it('cancels a copy without consuming history or losing the original selection', () => {
    const card = rect('a', 100, 100);
    const { result } = setup(false, { elements: [card], getElementsAtPosition: () => [card] });
    const before = useCanvasStore.getState();
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120, { altKey: true }));
      result.current.handlePointerMove(pointerEvent(190, 150));
    });
    expect(useCanvasStore.getState().elements).toHaveLength(2);
    act(() => result.current.handlePointerCancel(pointerEvent(190, 150)));
    const after = useCanvasStore.getState();
    expect(after.elements).toEqual(before.elements);
    expect(after.selectedIds).toEqual(new Set(['a']));
    expect(after.past).toBe(before.past);
    expect(after.future).toBe(before.future);
  });

  it('drags the complete multi-selection when pressing one selected element', () => {
    const elements = [rect('a', 100, 100), rect('b', 300, 100)];
    const { result } = setup(false, { elements, getElementsAtPosition: () => [elements[0]!] });
    useCanvasStore.setState({ selectedIds: new Set(['a', 'b']) });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerMove(pointerEvent(170, 140));
      result.current.handlePointerUp(pointerEvent(170, 140));
    });
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 150, y: 120 });
    expect(useCanvasStore.getState().elementsById.get('b')).toMatchObject({ x: 350, y: 120 });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set(['a', 'b']));
  });

  it('preserves a peer styling update during a drag and when the gesture is cancelled', () => {
    const card = rect('a', 100, 100);
    const { result } = setup(false, { elements: [card], getElementsAtPosition: () => [card] });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerMove(pointerEvent(150, 150));
    });
    act(() => {
      const store = useCanvasStore.getState();
      store.setElements(
        store.elements.map(element => ({
          ...element,
          strokeColor: '#00ff00',
          version: (element.version ?? 0) + 1,
        })),
        { skipHistory: true, preserveRemoteHistory: true }
      );
      result.current.handlePointerMove(pointerEvent(170, 170));
    });
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({
      x: 150,
      y: 150,
      strokeColor: '#00ff00',
    });
    act(() => result.current.handlePointerCancel(pointerEvent(170, 170)));
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({
      x: 100,
      y: 100,
      strokeColor: '#00ff00',
    });
    expect(useCanvasStore.getState().isDragging).toBe(false);
  });

  it('does not overwrite a peer change to a dragged coordinate on cancellation', () => {
    const card = rect('a', 100, 100);
    const { result } = setup(false, { elements: [card], getElementsAtPosition: () => [card] });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerMove(pointerEvent(150, 150));
    });
    act(() => {
      const store = useCanvasStore.getState();
      store.setElements(
        store.elements.map(element => ({
          ...element,
          x: 500,
          version: (element.version ?? 0) + 1,
        })),
        { skipHistory: true, preserveRemoteHistory: true }
      );
      result.current.handlePointerCancel(pointerEvent(150, 150));
    });
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 500, y: 100 });
  });

  it('restores the redo branch after a cancelled drag that received a peer update', () => {
    const card = rect('a', 100, 100);
    const other = rect('b', 300, 100);
    const { result } = setup(false, {
      elements: [card, other],
      getElementsAtPosition: () => [card],
    });
    act(() => {
      const store = useCanvasStore.getState();
      store.updateElement('b', { x: 400 });
      store.undo();
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerMove(pointerEvent(150, 150));
    });
    expect(useCanvasStore.getState().future).toHaveLength(0);
    act(() => {
      const store = useCanvasStore.getState();
      store.setElements(
        store.elements.map(element =>
          element.id === 'a'
            ? { ...element, strokeColor: '#00ff00', version: (element.version ?? 0) + 1 }
            : element
        ),
        { skipHistory: true, preserveRemoteHistory: true }
      );
      result.current.handlePointerCancel(pointerEvent(150, 150));
    });
    const cancelled = useCanvasStore.getState();
    expect(cancelled.past).toHaveLength(0);
    expect(cancelled.future).toHaveLength(1);
    expect(cancelled.gestureHistory).toBeNull();
    act(() => cancelled.redo());
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({
      x: 100,
      y: 100,
      strokeColor: '#00ff00',
    });
    expect(useCanvasStore.getState().elementsById.get('b')).toMatchObject({ x: 400 });
  });

  it('narrows a multi-selection only for a click and toggles it with Shift', () => {
    const elements = [rect('a', 100, 100), rect('b', 300, 100)];
    const { result } = setup(false, { elements, getElementsAtPosition: () => [elements[0]!] });
    useCanvasStore.setState({ selectedIds: new Set(['a', 'b']) });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerUp(pointerEvent(120, 120));
    });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set(['a']));
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120, { shiftKey: true }));
      result.current.handlePointerUp(pointerEvent(120, 120, { shiftKey: true }));
    });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set());
  });

  it('excludes locally locked and foreign-locked group members when pressing a group', () => {
    const elements = [
      rect('a', 100, 100, { groupId: 'group' }),
      rect('b', 300, 100, { groupId: 'group', locked: true }),
      rect('c', 500, 100, { groupId: 'group' }),
    ];
    const locks = vi.fn<(ids: Iterable<string>) => void>();
    const { result } = setup(false, {
      elements,
      getElementsAtPosition: () => [elements[0]!],
      lockElementsForGesture: locks,
    });
    useCanvasStore.setState({ elementLocks: new Map([['c', 'peer']]) });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
      result.current.handlePointerMove(pointerEvent(170, 140));
      result.current.handlePointerUp(pointerEvent(170, 140));
    });
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 150, y: 120 });
    expect(useCanvasStore.getState().elementsById.get('b')).toMatchObject({ x: 300, y: 100 });
    expect(useCanvasStore.getState().elementsById.get('c')).toMatchObject({ x: 500, y: 100 });
    expect([...locks.mock.calls[0]![0]]).toEqual(['a']);
  });

  it('drags only the unlocked members, and leaves a foreign lock alone', () => {
    const elements = [rect('a', 100, 100), rect('b', 300, 100)];
    const lockElementsForGesture = vi.fn<(ids: Iterable<string>) => void>();
    const { result } = setup(false, {
      elements,
      getElementsAtPosition: () => [],
      getElementAtPosition: () => null,
      lockElementsForGesture,
    });
    useCanvasStore.setState({
      selectedIds: new Set(['a', 'b']),
      elementLocks: new Map([['b', 'someone-else']]),
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
    });

    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(lockElementsForGesture).not.toHaveBeenCalled();
    expect(result.current.interactionRef.current.pendingDrag).not.toBeNull();

    act(() => {
      result.current.handlePointerMove(pointerEvent(170, 140));
    });

    expect(useCanvasStore.getState().isDragging).toBe(true);
    expect(Array.from(result.current.interactionRef.current.dragInitialElements!.keys())).toEqual([
      'a',
    ]);
    expect(Array.from(lockElementsForGesture.mock.calls[0]![0] as Set<string>)).toEqual(['a']);

    const state = useCanvasStore.getState();
    expect(state.elementsById.get('a')).toMatchObject({ x: 150, y: 120 });
    expect(state.elementsById.get('b')).toMatchObject({ x: 300, y: 100 });
  });

  it('falls through to a marquee when every selected member is locked elsewhere', () => {
    const elements = [rect('a', 100, 100)];
    const lockElementsForGesture = vi.fn<(ids: Iterable<string>) => void>();
    const { result } = setup(false, {
      elements,
      getElementsAtPosition: () => [],
      lockElementsForGesture,
    });
    useCanvasStore.setState({
      selectedIds: new Set(['a']),
      elementLocks: new Map([['a', 'someone-else']]),
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
    });

    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(lockElementsForGesture).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
    expect(result.current.interactionRef.current.pendingMarqueeStart).toEqual({ x: 120, y: 120 });

    act(() => {
      result.current.handlePointerMove(pointerEvent(200, 200));
    });
    expect(useCanvasStore.getState().marqueeSelection).toMatchObject({ active: true });
  });

  it('ignores unselected elements sitting inside the selection bounds', () => {
    const elements = [rect('a', 100, 100), rect('b', 150, 150)];
    const lockElementsForGesture = vi.fn<(ids: Iterable<string>) => void>();
    const { result } = setup(false, {
      elements,
      getElementsAtPosition: () => [],
      lockElementsForGesture,
    });
    useCanvasStore.setState({ selectedIds: new Set(['a']) });

    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(160, 190));
    });

    const state = useCanvasStore.getState();
    expect(state.elementsById.get('a')).toMatchObject({ x: 140, y: 170 });
    expect(state.elementsById.get('b')).toMatchObject({ x: 150, y: 150 });
  });

  it('does not treat a press outside the selection bounds as a drag', () => {
    const elements = [rect('a', 100, 100)];
    const { result } = setup(false, { elements, getElementsAtPosition: () => [] });
    useCanvasStore.setState({ selectedIds: new Set(['a']) });

    act(() => {
      result.current.handlePointerDown(pointerEvent(400, 400));
    });

    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
    act(() => {
      result.current.handlePointerMove(pointerEvent(450, 450));
    });
    expect(useCanvasStore.getState().marqueeSelection).toMatchObject({ active: true });
  });
});

describe('double click', () => {
  it('opens the text editor in place and does not touch the selection', () => {
    const target = text('t', 100, 100);
    const { result } = setup(false, { getElementAtPosition: () => target });

    act(() => {
      useCanvasStore.getState().setSelectedIds(new Set(['other']));
    });

    act(() => {
      result.current.handleDoubleClick(pointerEvent(110, 110, { detail: 2 }));
    });

    expect(useCanvasStore.getState().textInput).toMatchObject({
      x: 100,
      y: 100,
      existingElementId: 't',
      value: 'hi',
    });
    expect(Array.from(useCanvasStore.getState().selectedIds)).toEqual(['other']);
    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
  });

  it('falls through to the normal press flow when the double click misses', () => {
    const { result, props } = setup(false, {
      getElementAtPosition: () => null,
      getElementsAtPosition: () => [],
    });

    act(() => {
      result.current.handleDoubleClick(pointerEvent(300, 300, { detail: 2 }));
    });

    expect(props.getElementAtPosition).toHaveBeenCalled();
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
    expect(result.current.interactionRef.current.pendingMarqueeStart).toBeNull();
  });
});

describe('overlay guard', () => {
  it('ignores a press whose target opts into pointer events', () => {
    const { result } = setup(false, { getElementsAtPosition: () => [] });
    const target = document.createElement('div');
    target.className = 'pointer-events-auto';

    act(() => {
      result.current.handlePointerDown(pointerEvent(300, 300, { target }));
    });

    const state = useCanvasStore.getState();
    expect(state.marqueeSelection).toBeNull();
    expect(state.isPanning).toBe(false);
    expect(state.cursorPosition).toBeNull();
  });
});

describe('read-only', () => {
  it('tracks the cursor but never moves an element mid-gesture', () => {
    const elements = [rect('a', 100, 100)];
    const { result } = setup(true, { elements, getElementsAtPosition: () => [] });

    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.dragging = true;
      interaction.historyPushed = false;
      interaction.dragStartCanvasPos = { x: 0, y: 0 };
      interaction.dragInitialElements = new Map([['a', structuredClone(elements[0]!)]]);
    });

    act(() => {
      result.current.handlePointerMove(pointerEvent(60, 40));
    });

    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 100, y: 100 });
    expect(useCanvasStore.getState().cursorPosition).toEqual({ x: 60, y: 40 });
  });
});

describe('drop failures', () => {
  it('keeps the good file when a sibling upload fails', async () => {
    uploadSpy.mockImplementation(async (file: File) => {
      if (file.name === 'bad.png') throw new Error('upload failed');
      return 'https://cdn.example/good.png';
    });
    loadSpy.mockResolvedValue({
      src: 'https://cdn.example/good.png',
      naturalWidth: 40,
      naturalHeight: 20,
      displayWidth: 40,
      displayHeight: 20,
    });
    const { result } = setup(false);
    const dragEvent = {
      preventDefault: vi.fn(),
      clientX: 200,
      clientY: 100,
      dataTransfer: {
        files: [
          new File(['x'], 'bad.png', { type: 'image/png' }),
          new File(['x'], 'good.png', { type: 'image/png' }),
        ],
      },
    } as unknown as React.DragEvent;

    await act(async () => {
      await result.current.handleDrop(dragEvent);
    });

    const elements = useCanvasStore.getState().elements;
    expect(elements).toHaveLength(1);
    expect((elements[0] as unknown as { src: string }).src).toBe('https://cdn.example/good.png');
  });
});

describe('resize gestures beyond the box handle', () => {
  it('moves the origin of a rotated shape with the rotation, not the axis', () => {
    const elements = [rect('a', 200, 200, { width: 100, height: 100, angle: Math.PI / 2 })];
    const { result } = setup(false, { elements });
    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.resizing = true;
      interaction.historyPushed = false;
      interaction.resizeHandle = 'se';
      interaction.resizeStartCanvasPos = { x: 0, y: 0 };
      interaction.resizeInitialEl = structuredClone(elements[0]!);
      useCanvasStore.getState().setIsResizing(true);
    });

    act(() => {
      result.current.handlePointerMove(pointerEvent(40, 20));
    });

    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({
      x: 170,
      y: 210,
      width: 140,
      height: 120,
    });
  });

  it('re-wraps a text element and turns off its auto-resize on a side drag', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText: (t: string) => ({ width: t.length * 4 }),
    } as unknown as CanvasRenderingContext2D);

    const elements = [
      element('t', {
        type: 'text',
        x: 100,
        y: 100,
        width: 200,
        height: 20,
        text: 'a long single line of words',
        originalText: 'a long single line of words',
        fontSize: 16,
        fontFamily: 'Arial',
        autoResize: true,
      }),
    ];
    const { result } = setup(false, { elements });
    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.resizing = true;
      interaction.historyPushed = false;
      interaction.resizeHandle = 'e';
      interaction.resizeStartCanvasPos = { x: 0, y: 0 };
      interaction.resizeInitialEl = structuredClone(elements[0]!);
      useCanvasStore.getState().setIsResizing(true);
    });

    act(() => {
      result.current.handlePointerMove(pointerEvent(-160, 0));
    });

    const resized = useCanvasStore.getState().elementsById.get('t')!;
    expect((resized as unknown as { text: string }).text).toContain('\n');
    expect(resized).toMatchObject({ autoResize: false });
    expect(resized.width).toBeLessThan(200);
    getContext.mockRestore();
  });

  it('scales a linear path when its box is dragged by a compass handle', () => {
    const elements = [
      element('ar', {
        type: 'arrow',
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 40 },
        ],
      }),
    ];
    const { result } = setup(false, { elements });
    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.resizing = true;
      interaction.historyPushed = false;
      interaction.resizeHandle = 'se';
      interaction.resizeStartCanvasPos = { x: 0, y: 0 };
      interaction.resizeInitialEl = structuredClone(elements[0]!);
      useCanvasStore.getState().setIsResizing(true);
    });

    act(() => {
      result.current.handlePointerMove(pointerEvent(50, 0));
    });

    const resized = useCanvasStore.getState().elementsById.get('ar')!;
    expect(resized).toMatchObject({ x: 0, y: 0, width: 150, height: 40 });
    expect(resized.points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 40 },
    ]);
  });

  it('scales a perfectly axis-aligned linear path', () => {
    const horizontal = arrow('flat', 0, 0, {});
    const { result } = setup(false, { elements: [horizontal] });
    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.resizing = true;
      interaction.historyPushed = false;
      interaction.resizeHandle = 'se';
      interaction.resizeStartCanvasPos = { x: 0, y: 0 };
      interaction.resizeInitialEl = structuredClone(horizontal);
      useCanvasStore.getState().setIsResizing(true);
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(50, 0));
    });

    const flat = useCanvasStore.getState().elementsById.get('flat')!;
    expect(flat).toMatchObject({ width: 150 });
    expect(flat.points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 0 },
    ]);
  });

  it('leaves an element that cannot be dragged as a path alone', () => {
    const elements = [rect('a', 100, 100)];
    const { result } = setup(false, { elements });
    act(() => {
      const interaction = result.current.interactionRef.current;
      interaction.resizing = true;
      interaction.historyPushed = false;
      interaction.resizeHandle = 'arrow-end';
      interaction.resizeStartCanvasPos = { x: 0, y: 0 };
      interaction.resizeInitialEl = structuredClone(elements[0]!);
      useCanvasStore.getState().setIsResizing(true);
    });

    act(() => {
      result.current.handlePointerMove(pointerEvent(40, 40));
    });

    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({
      x: 100,
      y: 100,
      width: 100,
      height: 80,
    });
  });
});

describe('nested group member selection', () => {
  it('deep-selects the clicked leaf, then restores outer group selection after exiting', () => {
    const a = rect('a', 100, 100, { groupId: 'outer', groupIds: ['inner', 'outer'] });
    const b = rect('b', 300, 100, { groupId: 'outer', groupIds: ['inner', 'outer'] });
    const c = rect('c', 500, 100, { groupId: 'outer', groupIds: ['outer'] });
    const { result } = setup(false, {
      elements: [a, b, c],
      getElementsAtPosition: x => [x < 250 ? a : x < 450 ? b : c],
    });
    act(() => {
      result.current.handlePointerDown(pointerEvent(120, 120, { ctrlKey: true }));
      result.current.handlePointerUp(pointerEvent(120, 120, { ctrlKey: true }));
    });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set(['a']));
    act(() => {
      result.current.handlePointerDown(pointerEvent(320, 120));
      result.current.handlePointerUp(pointerEvent(320, 120));
    });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set(['b']));
    act(() => {
      result.current.cancelActiveGesture();
    });
    act(() => {
      result.current.handlePointerDown(pointerEvent(320, 120));
      result.current.handlePointerUp(pointerEvent(320, 120));
    });
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set(['a', 'b', 'c']));
  });
});

describe('pen navigation', () => {
  it('pans with a finger while pen mode is active without starting a drawing', () => {
    const { result } = setup(false);
    useCanvasStore.setState({ penMode: true, activeTool: 'freedraw' });
    act(() => {
      result.current.handlePointerDown(
        pointerEvent(100, 100, { pointerType: 'touch', pointerId: 1 })
      );
      result.current.handlePointerMove(
        pointerEvent(150, 130, { pointerType: 'touch', pointerId: 1 })
      );
      result.current.handlePointerUp(
        pointerEvent(150, 130, { pointerType: 'touch', pointerId: 1 })
      );
    });
    const state = useCanvasStore.getState();
    expect(state.panX).toBe(50);
    expect(state.panY).toBe(30);
    expect(state.isDrawing).toBe(false);
    expect(state.elements).toHaveLength(0);
  });
});

describe('eraser', () => {
  it('never marks an element locked by another user for deletion', () => {
    const frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      const id = nextFrameId++;
      frameQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
      frameQueue.delete(id);
    });
    const elements = [rect('a', 100, 100)];
    const { result } = setup(false, { elements });
    useCanvasStore.setState({
      elementLocks: new Map([['a', 'someone-else']]),
      activeTool: 'eraser',
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 140));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(155, 145));
    });
    act(() => {
      const pending = Array.from(frameQueue.values());
      frameQueue.clear();
      for (const cb of pending) cb(performance.now());
    });

    expect(useCanvasStore.getState().eraserPath).toHaveLength(2);
    expect(Array.from(result.current.eraserHitIdsRef.current)).toEqual([]);

    act(() => {
      result.current.handlePointerUp(pointerEvent(155, 145));
    });

    expect(useCanvasStore.getState().elementsById.has('a')).toBe(true);
    expect(useCanvasStore.getState().isDrawing).toBe(false);
  });

  it('previews during the stroke, then deletes as one undo step', () => {
    const frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      const id = nextFrameId++;
      frameQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
      frameQueue.delete(id);
    });
    const runFrames = () => {
      const pending = Array.from(frameQueue.values());
      frameQueue.clear();
      for (const cb of pending) cb(performance.now());
    };

    const elements = [rect('a', 100, 100), rect('keep', 900, 100)];
    const { result } = setup(false, { elements });
    useCanvasStore.setState({ activeTool: 'eraser' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 140));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(155, 145));
    });
    act(() => {
      runFrames();
    });

    expect(useCanvasStore.getState().elementsById.has('a')).toBe(true);
    expect(useCanvasStore.getState().past).toHaveLength(0);

    act(() => {
      result.current.handlePointerUp(pointerEvent(155, 145));
    });
    expect(useCanvasStore.getState().past).toHaveLength(1);
    expect(useCanvasStore.getState().eraserPath).toEqual([]);

    act(() => {
      useCanvasStore.getState().undo();
    });
    expect(useCanvasStore.getState().elementsById.has('a')).toBe(true);
    expect(useCanvasStore.getState().elementsById.has('keep')).toBe(true);
  });

  it('writes no history for a stroke that erases nothing', () => {
    const frameQueue = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      const id = nextFrameId++;
      frameQueue.set(id, cb);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => {
      frameQueue.delete(id);
    });

    const elements = [rect('a', 100, 100)];
    const { result } = setup(false, { elements });
    useCanvasStore.setState({ activeTool: 'eraser' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(10, 10));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(12, 12));
    });
    act(() => {
      const pending = Array.from(frameQueue.values());
      frameQueue.clear();
      for (const cb of pending) cb(performance.now());
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(12, 12));
    });

    expect(useCanvasStore.getState().elementsById.has('a')).toBe(true);
    expect(useCanvasStore.getState().past).toHaveLength(0);
  });

  it('deletes an arrow together with a label the stroke never touched', () => {
    const elements = [
      arrow('ar', 100, 100, { labelId: 'lb' }),
      text('lb', 700, 700),
      rect('keep', 900, 100),
    ];
    const maybeRevertToSelectTool = vi.fn<(tool: ActiveTool) => void>();
    const { result } = setup(false, { elements, maybeRevertToSelectTool });
    useCanvasStore.setState({ activeTool: 'eraser' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 100));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(150, 100));
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(150, 100));
    });

    const ids = Array.from(useCanvasStore.getState().elementsById.keys()).sort();
    expect(ids).toEqual(['keep']);
    expect(Array.from(result.current.eraserHitIdsRef.current)).toEqual([]);
    expect(useCanvasStore.getState().eraserPath).toEqual([]);
    expect(maybeRevertToSelectTool).toHaveBeenCalledWith('eraser');
  });
});

describe('cancelActiveGesture', () => {
  it('rolls a drag back to its start snapshot and releases the locks', () => {
    const elements = [rect('a', 100, 100)];
    const unlockGestureElements = vi.fn();
    const { result } = setup(false, {
      elements,
      unlockGestureElements,
      getElementAtPosition: () => elements[0]!,
      getElementsAtPosition: () => elements,
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 140));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(200, 140));
    });
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 150 });

    let cancelled = false;
    act(() => {
      cancelled = result.current.cancelActiveGesture();
    });

    expect(cancelled).toBe(true);
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 100, y: 100 });
    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(unlockGestureElements).toHaveBeenCalled();
  });

  it('reports false when nothing is armed', () => {
    const { result } = setup(false);
    let cancelled = true;
    act(() => {
      cancelled = result.current.cancelActiveGesture();
    });
    expect(cancelled).toBe(false);
  });
});

describe('click versus drag disambiguation', () => {
  it('takes no locks and arms nothing on a plain click', () => {
    const elements = [rect('a', 100, 100)];
    const lockElementsForGesture = vi.fn();
    const { result } = setup(false, {
      elements,
      lockElementsForGesture,
      getElementAtPosition: () => elements[0]!,
      getElementsAtPosition: () => elements,
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 140));
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(150, 140));
    });

    expect(useCanvasStore.getState().selectedIds.has('a')).toBe(true);
    expect(lockElementsForGesture).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().isDragging).toBe(false);
    expect(result.current.interactionRef.current.dragging).toBe(false);
    expect(useCanvasStore.getState().past).toHaveLength(0);
  });

  it('ignores sub-threshold jitter, then drags from the press point without jumping', () => {
    const elements = [rect('a', 100, 100)];
    const lockElementsForGesture = vi.fn();
    const { result } = setup(false, {
      elements,
      lockElementsForGesture,
      getElementAtPosition: () => elements[0]!,
      getElementsAtPosition: () => elements,
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(150, 140));
    });
    act(() => {
      result.current.handlePointerMove(pointerEvent(151, 140));
    });
    expect(result.current.interactionRef.current.dragging).toBe(false);
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 100 });
    expect(lockElementsForGesture).not.toHaveBeenCalled();

    act(() => {
      result.current.handlePointerMove(pointerEvent(200, 140));
    });
    expect(result.current.interactionRef.current.dragging).toBe(true);
    expect(lockElementsForGesture).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().elementsById.get('a')).toMatchObject({ x: 150 });
  });

  it('starts no marquee for a click on empty space', () => {
    const elements = [rect('a', 100, 100)];
    const { result } = setup(false, {
      elements,
      getElementAtPosition: () => null,
      getElementsAtPosition: () => [],
    });
    useCanvasStore.setState({ selectedIds: new Set(['a']) });

    act(() => {
      result.current.handlePointerDown(pointerEvent(10, 10));
    });
    expect(useCanvasStore.getState().selectedIds.size).toBe(0);
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
    act(() => {
      result.current.handlePointerUp(pointerEvent(10, 10));
    });
    expect(useCanvasStore.getState().selectedIds.size).toBe(0);
    expect(useCanvasStore.getState().marqueeSelection).toBeNull();
  });
});

describe('image tool', () => {
  function captureFileInput() {
    const captured: HTMLInputElement[] = [];
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement
    ) {
      captured.push(this);
    });
    return captured;
  }

  async function choose(input: HTMLInputElement, file: File) {
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    const event = new Event('change');
    Object.defineProperty(event, 'target', { value: input, configurable: true });
    await input.onchange?.(event);
  }

  it('centres the uploaded image on the press point and reverts to select', async () => {
    uploadSpy.mockResolvedValue('https://cdn.example/pick.png');
    loadSpy.mockResolvedValue({
      src: 'https://cdn.example/pick.png',
      naturalWidth: 400,
      naturalHeight: 200,
      displayWidth: 400,
      displayHeight: 200,
    });
    const inputs = captureFileInput();
    const maybeRevertToSelectTool = vi.fn<(tool: ActiveTool) => void>();
    const { result } = setup(false, { maybeRevertToSelectTool }, true);
    useCanvasStore.setState({ activeTool: 'image' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(300, 200));
    });

    expect(inputs).toHaveLength(1);
    expect(inputs[0]!.accept).toBe('image/*');
    expect(useCanvasStore.getState().isDrawing).toBe(false);

    await choose(inputs[0]!, new File(['x'], 'pick.png', { type: 'image/png' }));

    const elements = useCanvasStore.getState().elements;
    expect(elements).toHaveLength(1);
    expect(elements[0]).toMatchObject({
      type: 'image',
      src: 'https://cdn.example/pick.png',
      x: 100,
      y: 100,
      width: 400,
      height: 200,
    });
    expect(maybeRevertToSelectTool).toHaveBeenCalledWith('image');
  });

  it('adds nothing when the upload fails', async () => {
    uploadSpy.mockRejectedValue(new Error('offline'));
    const inputs = captureFileInput();
    const { result } = setup(false);
    useCanvasStore.setState({ activeTool: 'image' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(300, 200));
    });
    await choose(inputs[0]!, new File(['x'], 'pick.png', { type: 'image/png' }));

    expect(useCanvasStore.getState().elements).toHaveLength(0);
  });

  it('ignores an upload from before the controller resumed', async () => {
    let finishUpload!: (url: string) => void;
    uploadSpy.mockReturnValue(
      new Promise(resolve => {
        finishUpload = resolve;
      })
    );
    loadSpy.mockResolvedValue({
      src: 'https://cdn.example/old.png',
      naturalWidth: 10,
      naturalHeight: 10,
      displayWidth: 10,
      displayHeight: 10,
    });
    const inputs = captureFileInput();
    const { result } = setup();
    useCanvasStore.setState({ activeTool: 'image' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(300, 200));
    });
    const pending = choose(inputs[0]!, new File(['x'], 'old.png', { type: 'image/png' }));
    expect(uploadSpy).toHaveBeenCalledOnce();
    act(() => {
      result.current.controller.dispose();
      result.current.controller.resume();
    });
    finishUpload('https://cdn.example/old.png');
    await pending;

    expect(useCanvasStore.getState().elements).toHaveLength(0);
  });

  it('does not yank the user back to a tool they already left', async () => {
    let releaseUpload: (url: string) => void = () => {};
    uploadSpy.mockReturnValue(
      new Promise<string>(resolve => {
        releaseUpload = resolve;
      })
    );
    loadSpy.mockResolvedValue({
      src: 'https://cdn.example/slow.png',
      naturalWidth: 10,
      naturalHeight: 10,
      displayWidth: 10,
      displayHeight: 10,
    });
    const inputs = captureFileInput();
    const maybeRevertToSelectTool = vi.fn<(tool: ActiveTool) => void>();
    const { result } = setup(false, { maybeRevertToSelectTool });
    useCanvasStore.setState({ activeTool: 'image' });

    act(() => {
      result.current.handlePointerDown(pointerEvent(300, 200));
    });
    act(() => {
      useCanvasStore.setState({ activeTool: 'rectangle' });
    });
    releaseUpload('https://cdn.example/slow.png');
    await choose(inputs[0]!, new File(['x'], 'slow.png', { type: 'image/png' }));

    expect(useCanvasStore.getState().elements).toHaveLength(1);
    expect(maybeRevertToSelectTool).not.toHaveBeenCalled();
  });
});

describe('frame hand-off', () => {
  it('drags a selected frame and its children together', () => {
    const frame = element('frame', { type: 'frame', x: 0, y: 0, width: 400, height: 400 });
    const child = rect('child', 40, 40, { frameId: frame.id });
    const { result } = setup(false, {
      elements: [frame, child],
      getElementsAtPosition: () => [frame],
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(0, 0));
      result.current.handlePointerMove(pointerEvent(40, 50));
      result.current.handlePointerUp();
    });

    const { elementsById } = useCanvasStore.getState();
    expect(elementsById.get('frame')).toMatchObject({ x: 40, y: 50 });
    expect(elementsById.get('child')).toMatchObject({ x: 80, y: 90, frameId: frame.id });
  });

  it('detaches an independently dragged child on release and restores membership on undo', () => {
    const frame = element('frame', { type: 'frame', x: 0, y: 0, width: 400, height: 400 });
    const child = rect('child', 40, 40, { frameId: frame.id, groupId: 'independent' });
    const { result } = setup(false, {
      elements: [frame, child],
      getElementsAtPosition: () => [child],
    });

    act(() => {
      result.current.handlePointerDown(pointerEvent(40, 40));
      result.current.handlePointerMove(pointerEvent(440, 40));
    });
    expect(useCanvasStore.getState().elementsById.get('child')?.frameId).toBe(frame.id);

    act(() => result.current.handlePointerUp());
    const after = useCanvasStore.getState();
    expect(after.selectedIds).toEqual(new Set([child.id]));
    expect(after.elementsById.get('frame')?.x).toBe(0);
    expect(after.elementsById.get('child')).toMatchObject({
      x: 440,
      frameId: undefined,
      groupId: 'independent',
    });

    act(() => useCanvasStore.getState().undo());
    expect(useCanvasStore.getState().elementsById.get('child')).toMatchObject({
      x: 40,
      frameId: frame.id,
    });
  });

  it('hands a finished frame to the grouping pass and nothing else', () => {
    const frame = element('f', { type: 'frame', x: 0, y: 0 });
    const applyFrameGrouping = vi.fn<(f: DriplElement) => void>();
    const maybeRevertToSelectTool = vi.fn<(tool: ActiveTool) => void>();
    const { result } = setup(false, {
      finishDrawing: vi.fn(() => frame),
      applyFrameGrouping,
      maybeRevertToSelectTool,
    });
    useCanvasStore.setState({ activeTool: 'frame', isDrawing: true });

    act(() => {
      result.current.handlePointerUp(pointerEvent(100, 100));
    });

    expect(applyFrameGrouping).toHaveBeenCalledTimes(1);
    expect(applyFrameGrouping.mock.calls[0]![0]).toBe(frame);
    expect(useCanvasStore.getState().isDrawing).toBe(false);
    expect(maybeRevertToSelectTool).toHaveBeenCalledWith('frame');
  });

  it('does not run the grouping pass for a non-frame commit', () => {
    const applyFrameGrouping = vi.fn<(f: DriplElement) => void>();
    const { result } = setup(false, {
      finishDrawing: vi.fn(() => rect('r', 0, 0)),
      applyFrameGrouping,
    });
    useCanvasStore.setState({ activeTool: 'rectangle', isDrawing: true });

    act(() => {
      result.current.handlePointerUp(pointerEvent(100, 100));
    });

    expect(applyFrameGrouping).not.toHaveBeenCalled();
    expect(useCanvasStore.getState().isDrawing).toBe(false);
  });
});

describe('temporary pan tool restore', () => {
  it('never records or restores a tool around a space pan', () => {
    const { result } = setup(false);

    act(() => {
      result.current.interactionRef.current.isSpacePressed = true;
    });
    act(() => {
      result.current.handlePointerDown(pointerEvent(0, 0));
    });
    expect(result.current.lastToolBeforeSpaceRef.current).toBeNull();

    act(() => {
      result.current.interactionRef.current.isSpacePressed = false;
      useCanvasStore.setState({ activeTool: 'hand' });
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(10, 10));
    });

    expect(useCanvasStore.getState().activeTool).toBe('hand');
    expect(useCanvasStore.getState().isPanning).toBe(false);
  });

  it('leaves a tool the user picked mid-gesture alone', () => {
    const { result } = setup(false);
    act(() => {
      result.current.interactionRef.current.isSpacePressed = true;
    });
    act(() => {
      result.current.handlePointerDown(pointerEvent(0, 0));
    });
    act(() => {
      result.current.interactionRef.current.isSpacePressed = false;
      useCanvasStore.setState({ activeTool: 'rectangle' });
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(10, 10));
    });

    expect(useCanvasStore.getState().activeTool).toBe('rectangle');
  });

  it('keeps the hand tool when the gesture began on the hand tool', () => {
    const { result } = setup(false);
    act(() => {
      useCanvasStore.setState({ activeTool: 'hand' });
    });
    act(() => {
      result.current.handlePointerDown(pointerEvent(0, 0));
    });
    act(() => {
      result.current.handlePointerUp(pointerEvent(10, 10));
    });

    expect(useCanvasStore.getState().activeTool).toBe('hand');
  });
});
