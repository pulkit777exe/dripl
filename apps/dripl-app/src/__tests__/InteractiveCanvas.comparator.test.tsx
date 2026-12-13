import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

vi.mock('@/renderer/interactiveScene', () => ({
  renderInteractiveScene: vi.fn(),
}));

import InteractiveCanvas from '@/components/canvas/InteractiveCanvas';
import { renderInteractiveScene } from '@/renderer/interactiveScene';
import type { CollaboratorCursor } from '@/renderer/interactiveScene';

const draw = vi.mocked(renderInteractiveScene);

type CanvasProps = React.ComponentProps<typeof InteractiveCanvas>;
type Viewport = CanvasProps['viewport'];

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(private readonly callback: () => void) {
    MockResizeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  unobserve = vi.fn();
  disconnect = vi.fn(() => {
    this.disconnected = true;
  });
  trigger() {
    this.callback();
  }
}

function rect(id: string, overrides: Partial<DriplElement> = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    version: 1,
    versionNonce: 1,
    ...overrides,
  } as DriplElement;
}

function cursor(userId: string, x: number, y: number): CollaboratorCursor {
  return { userId, displayName: `User ${userId}`, color: '#E8462A', x, y, updatedAt: 1 };
}

function container(width = 800, height = 600) {
  const node = document.createElement('div');
  Object.defineProperty(node, 'offsetWidth', { configurable: true, get: () => width });
  Object.defineProperty(node, 'offsetHeight', { configurable: true, get: () => height });
  document.body.appendChild(node);
  return node;
}

function viewport(overrides: Partial<Viewport> = {}): Viewport {
  return { x: 0, y: 0, width: 800, height: 600, zoom: 1, ...overrides };
}

const EMPTY_ELEMENTS: DriplElement[] = [];
const EMPTY_SELECTED: Set<string> = new Set<string>();
const EMPTY_ERASER_PATH: Array<{ x: number; y: number }> = [];
const DEFAULT_VIEWPORT: Viewport = viewport();

const containerRefs = new WeakMap<HTMLDivElement, CanvasProps['containerRef']>();

function refFor(el: HTMLDivElement): CanvasProps['containerRef'] {
  const existing = containerRefs.get(el);
  if (existing) return existing;
  const ref = { current: el } as CanvasProps['containerRef'];
  containerRefs.set(el, ref);
  return ref;
}

function propsFor(el: HTMLDivElement, overrides: Partial<CanvasProps> = {}): CanvasProps {
  return {
    containerRef: refFor(el),
    elements: EMPTY_ELEMENTS,
    selectedIds: EMPTY_SELECTED,
    draftElement: null,
    eraserPath: EMPTY_ERASER_PATH,
    viewport: DEFAULT_VIEWPORT,
    ...overrides,
  };
}

function drawFrame() {
  act(() => {
    vi.advanceTimersToNextFrame();
  });
}

function renderCanvas(
  el: HTMLDivElement,
  overrides: Partial<CanvasProps> = {}
): ReturnType<typeof render> {
  return render(<InteractiveCanvas {...propsFor(el, overrides)} />);
}

function dispatchPointerMove(canvas: HTMLElement, clientX: number, clientY: number): void {
  const event = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
  Object.defineProperty(event, 'pointerId', { configurable: true, value: 1 });
  fireEvent(canvas, event);
}

function lastDrawConfig(): Parameters<typeof renderInteractiveScene>[0] {
  const call = draw.mock.calls.at(-1);
  if (!call) throw new Error('renderInteractiveScene was never called');
  return call[0];
}

beforeEach(() => {
  vi.useFakeTimers();
  draw.mockClear();
  MockResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  vi.stubGlobal('devicePixelRatio', 1);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    {} as CanvasRenderingContext2D
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('InteractiveCanvas memo comparator', () => {
  it('skips the render when every field is unchanged', () => {
    const el = container();
    const base = propsFor(el);

    const { rerender } = render(<InteractiveCanvas {...base} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 3; i += 1) {
      rerender(<InteractiveCanvas {...{ ...base }} />);
    }
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('treats a new Set with the same members as unchanged', () => {
    const el = container();
    const elements: DriplElement[] = [];
    const first = new Set(['a']);
    const second = new Set(['a']);

    const { rerender } = render(
      <InteractiveCanvas {...propsFor(el, { elements, selectedIds: first })} />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(<InteractiveCanvas {...propsFor(el, { elements, selectedIds: second })} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it('re-renders when the selected members change at the same size', () => {
    const el = container();
    const elements = [rect('a'), rect('b')];

    const { rerender } = render(
      <InteractiveCanvas {...propsFor(el, { elements, selectedIds: new Set(['a']) })} />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(<InteractiveCanvas {...propsFor(el, { elements, selectedIds: new Set(['b']) })} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(2);

    rerender(
      <InteractiveCanvas {...propsFor(el, { elements, selectedIds: new Set(['a', 'b']) })} />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(3);
  });

  it('re-renders when the selection grows without losing the membership check', () => {
    const el = container();
    const elements = [rect('a'), rect('b')];

    const { rerender } = render(
      <InteractiveCanvas {...propsFor(el, { elements, selectedIds: new Set(['a']) })} />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(
      <InteractiveCanvas {...propsFor(el, { elements, selectedIds: new Set(['a', 'b']) })} />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('compares every viewport field individually', () => {
    const el = container();
    const elements: DriplElement[] = [];
    const start = viewport({ x: 10, y: 20, zoom: 2 });
    const build = (v: Viewport) => propsFor(el, { elements, viewport: v });

    const { rerender } = render(<InteractiveCanvas {...build(start)} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(<InteractiveCanvas {...build(viewport({ x: 10, y: 20, zoom: 2 }))} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    const fields: Array<[string, Viewport]> = [
      ['x', viewport({ x: 11, y: 20, zoom: 2 })],
      ['y', viewport({ x: 10, y: 21, zoom: 2 })],
      ['zoom', viewport({ x: 10, y: 20, zoom: 3 })],
      ['width', viewport({ x: 10, y: 20, zoom: 2, width: 900 })],
      ['height', viewport({ x: 10, y: 20, zoom: 2, height: 700 })],
    ];

    for (const [field, next] of fields) {
      const before = draw.mock.calls.length;
      rerender(<InteractiveCanvas {...build(next)} />);
      drawFrame();
      expect(draw.mock.calls.length, `viewport.${field} must invalidate`).toBeGreaterThan(before);
    }
  });

  it.each([
    ['x', { x: 1 }],
    ['y', { y: 1 }],
    ['zoom', { zoom: 2 }],
    ['width', { width: 801 }],
    ['height', { height: 601 }],
  ] as Array<['x' | 'y' | 'zoom' | 'width' | 'height', Partial<Viewport>]>)(
    'invalidates on viewport.%s alone, and skips when it comes back',
    (field, patch) => {
      const el = container();
      const elements: DriplElement[] = [];
      const build = (v: Viewport) => propsFor(el, { elements, viewport: v });

      const { rerender } = render(<InteractiveCanvas {...build(viewport())} />);
      drawFrame();
      expect(draw).toHaveBeenCalledTimes(1);

      rerender(<InteractiveCanvas {...build(viewport())} />);
      drawFrame();
      expect(draw).toHaveBeenCalledTimes(1);

      rerender(<InteractiveCanvas {...build(viewport({ ...patch }))} />);
      drawFrame();
      expect(draw.mock.calls.length, `${field} must invalidate on its own`).toBe(2);

      rerender(<InteractiveCanvas {...build(viewport({ ...patch }))} />);
      drawFrame();
      expect(draw.mock.calls.length, `a repeat of ${field} must skip`).toBe(2);
    }
  );

  it.each([
    ['draftElement', { draftElement: rect('draft') }],
    ['eraserPath', { eraserPath: [{ x: 1, y: 1 }] }],
    ['theme', { theme: 'light' as const }],
    [
      'marqueeSelection',
      { marqueeSelection: { start: { x: 0, y: 0 }, end: { x: 4, y: 4 }, active: true } },
    ],
    ['collaborators', { collaborators: [cursor('u1', 1, 2)] }],
    ['lockOwners', { lockOwners: new Map([['a', 'u1']]) }],
    ['localUserId', { localUserId: 'u1' }],
    ['hoveredBindingId', { hoveredBindingId: 'bind-1' }],
    ['startPointBindingId', { startPointBindingId: 'bind-2' }],
    ['preservePointerSamples', { preservePointerSamples: true }],
    ['onPointerDown', { onPointerDown: () => undefined }],
    ['onPointerMove', { onPointerMove: () => undefined }],
    ['onPointerUp', { onPointerUp: () => undefined }],
  ])('re-renders when %s changes', (_field, overrides) => {
    const el = container();
    const { rerender } = render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(<InteractiveCanvas {...propsFor(el, overrides as Partial<CanvasProps>)} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('re-renders on any new elements array', () => {
    const el = container();

    const { rerender } = render(<InteractiveCanvas {...propsFor(el, { elements: [rect('a')] })} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    rerender(<InteractiveCanvas {...propsFor(el, { elements: [rect('a')] })} />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(2);
  });
});

describe('InteractiveCanvas render-frame guards', () => {
  it('skips the draw when the 2D context is unavailable', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const el = container();

    render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();

    expect(draw).not.toHaveBeenCalled();
  });

  it('does not draw after unmount', () => {
    const el = container();
    const { unmount } = render(<InteractiveCanvas {...propsFor(el)} />);
    unmount();

    drawFrame();
    expect(draw).not.toHaveBeenCalled();
  });
});

describe('InteractiveCanvas draw configuration', () => {
  it('sizes the draw from the measured container, not the viewport', () => {
    const el = container(640, 480);
    render(
      <InteractiveCanvas {...propsFor(el, { viewport: viewport({ width: 320, height: 240 }) })} />
    );
    drawFrame();

    const config = lastDrawConfig();
    expect(config.viewport).toMatchObject({ width: 640, height: 480 });
    expect(config.canvasWidth).toBe(640);
    expect(config.canvasHeight).toBe(480);
    expect(config.viewport).toMatchObject({ x: 0, y: 0, zoom: 1 });
  });

  it('delegates committed elements and the grid to the static layer', () => {
    const el = container();
    render(<InteractiveCanvas {...propsFor(el, { elements: [rect('a')] })} />);
    drawFrame();

    expect(lastDrawConfig()).toMatchObject({
      renderCommittedElements: false,
      gridEnabled: false,
    });
    expect(lastDrawConfig().elements).toHaveLength(1);
  });

  it('defaults the theme to dark and forwards an explicit light', () => {
    const el = container();
    const { rerender } = render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();
    expect(lastDrawConfig().theme).toBe('dark');

    rerender(<InteractiveCanvas {...propsFor(el, { theme: 'light' })} />);
    drawFrame();
    expect(lastDrawConfig().theme).toBe('light');
  });

  it('forwards the collaboration and binding props', () => {
    const el = container();
    const collaborators: CollaboratorCursor[] = [cursor('u1', 5, 6)];
    const lockOwners = new Map([['a', 'u1']]);

    render(
      <InteractiveCanvas
        {...propsFor(el, {
          collaborators,
          lockOwners,
          localUserId: 'u1',
          hoveredBindingId: 'bind-1',
          startPointBindingId: 'bind-2',
        })}
      />
    );
    drawFrame();

    expect(lastDrawConfig()).toMatchObject({
      collaborators,
      lockOwners,
      localUserId: 'u1',
      hoveredBindingId: 'bind-1',
      startPointBindingId: 'bind-2',
    });
  });

  it('applies the documented defaults for the optional collaboration props', () => {
    const el = container();
    render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();

    const config = lastDrawConfig();
    expect(config.collaborators).toEqual([]);
    expect(config.lockOwners).toEqual(new Map());
    expect(config.localUserId).toBeNull();
  });
});

describe('InteractiveCanvas sizing', () => {
  it('scales the backing store by the device pixel ratio', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const el = container(500, 400);

    render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.width).toBe('500px');
    expect(canvas.style.height).toBe('400px');
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(800);
    expect(lastDrawConfig().dpr).toBe(2);
  });

  it('clamps a zero-sized container to a 1x1 backing store', () => {
    const el = container(0, 0);

    render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.width).toBe('1px');
    expect(canvas.style.height).toBe('1px');
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
  });

  it('does not size the canvas when the container ref is empty', () => {
    const emptyRef = { current: null } as unknown as CanvasProps['containerRef'];
    const utils = render(
      <InteractiveCanvas
        containerRef={emptyRef}
        elements={[]}
        selectedIds={new Set<string>()}
        draftElement={null}
        eraserPath={[]}
        viewport={viewport()}
      />
    );

    expect(() => drawFrame()).not.toThrow();
    expect(MockResizeObserver.instances).toHaveLength(0);
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.width).toBe(300);
    expect(canvas.height).toBe(150);
    expect(canvas.style.width).toBe('');
    utils.unmount();
  });

  it('re-sizes when the observed container reports a change', () => {
    const el = container(500, 400);
    renderCanvas(el);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    const observer = MockResizeObserver.instances[0];
    expect(observer?.observed[0]).toBe(el);

    Object.defineProperty(el, 'offsetWidth', { configurable: true, value: 900 });
    act(() => observer?.trigger());
    drawFrame();

    expect(draw).toHaveBeenCalledTimes(2);
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.width).toBe('900px');
  });

  it('falls back to a 1x ratio when the device pixel ratio is falsy', () => {
    vi.stubGlobal('devicePixelRatio', 0);
    const el = container(400, 300);

    render(<InteractiveCanvas {...propsFor(el)} />);
    drawFrame();

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(300);
    expect(lastDrawConfig().dpr).toBe(1);
  });

  it('still re-sizes from the window listener when ResizeObserver is absent', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    let width = 500;
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => width });
    Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 400 });
    document.body.appendChild(el);

    renderCanvas(el);
    drawFrame();

    expect(MockResizeObserver.instances).toHaveLength(0);
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.width).toBe('500px');

    width = 700;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    drawFrame();

    expect(canvas.style.width).toBe('700px');
  });

  it('removes the exact resize listener it registered, and the observer with it', () => {
    const el = container();
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { unmount } = renderCanvas(el);
    const observer = MockResizeObserver.instances[0];

    const registered = addSpy.mock.calls.find(([type]) => type === 'resize');
    expect(registered).toBeDefined();

    unmount();

    const removed = removeSpy.mock.calls.filter(([type]) => type === 'resize');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.[1]).toBe(registered?.[1]);
    expect(observer?.disconnected).toBe(true);
  });

  it('re-sizes and redraws on a window resize', () => {
    let width = 500;
    const el = document.createElement('div');
    Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => width });
    Object.defineProperty(el, 'offsetHeight', { configurable: true, value: 400 });
    document.body.appendChild(el);

    renderCanvas(el);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    width = 900;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    drawFrame();

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.width).toBe('900px');
    expect(draw).toHaveBeenCalledTimes(2);
  });
});

describe('InteractiveCanvas pointer handling', () => {
  it('focuses the canvas on pointer down', () => {
    const el = container();
    renderCanvas(el);

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(document.activeElement).not.toBe(canvas);

    fireEvent.pointerDown(canvas, { pointerId: 1 });

    expect(document.activeElement).toBe(canvas);
  });

  it('delivers the pending move before the pointer-down handler runs', () => {
    type PointerArgs = Parameters<NonNullable<CanvasProps['onPointerMove']>>;
    const order: string[] = [];
    const onPointerMove = vi.fn<(event: PointerArgs[0]) => void>(() => {
      order.push('move');
    });
    const onPointerDown = vi.fn<(event: PointerArgs[0]) => void>(() => {
      order.push('down');
    });
    const el = container();

    renderCanvas(el, { onPointerMove, onPointerDown });
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;

    dispatchPointerMove(canvas, 30, 40);
    fireEvent.pointerDown(canvas, { pointerId: 1 });

    expect(order).toEqual(['move', 'down']);
    expect(onPointerMove).toHaveBeenCalledTimes(1);
    expect(onPointerMove.mock.calls[0]?.[0]).toMatchObject({ clientX: 30, clientY: 40 });
  });

  it('delivers the pending move before the pointer-up handler runs', () => {
    const order: string[] = [];
    type PointerArgs = Parameters<NonNullable<CanvasProps['onPointerMove']>>;
    const onPointerMove = vi.fn<(event: PointerArgs[0]) => void>(() => {
      order.push('move');
    });
    const onPointerUp = vi.fn<(event: PointerArgs[0]) => void>(() => {
      order.push('up');
    });
    const el = container();
    renderCanvas(el, { onPointerMove, onPointerUp });

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    dispatchPointerMove(canvas, 44, 55);
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    expect(order).toEqual(['move', 'up']);
    expect(onPointerMove).toHaveBeenCalledTimes(1);
    expect(onPointerMove.mock.calls[0]?.[0]).toMatchObject({ clientX: 44, clientY: 55 });
  });

  it('rolls back on pointer cancel instead of finalising like pointer up', () => {
    const order: string[] = [];
    type PointerArgs = Parameters<NonNullable<CanvasProps['onPointerMove']>>;
    const onPointerMove = vi.fn<(event: PointerArgs[0]) => void>(() => {
      order.push('move');
    });
    const onPointerUp = vi.fn(() => {
      order.push('up');
    });
    const onPointerCancel = vi.fn(() => {
      order.push('cancel');
    });
    const el = container();
    renderCanvas(el, { onPointerMove, onPointerUp, onPointerCancel });
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;

    dispatchPointerMove(canvas, 44, 55);
    fireEvent.pointerCancel(canvas, { pointerId: 1 });

    expect(onPointerCancel).toHaveBeenCalledTimes(1);
    expect(onPointerUp).not.toHaveBeenCalled();
    expect(onPointerMove).not.toHaveBeenCalled();
    expect(order).toEqual(['cancel']);
  });

  it('finalises on leave only when the pointer is not captured', () => {
    const onPointerUp =
      vi.fn<(event: Parameters<NonNullable<CanvasProps['onPointerUp']>>[0]) => void>();
    const el = container();
    const { rerender } = renderCanvas(el, { onPointerUp });
    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;

    fireEvent.pointerLeave(canvas, { pointerId: 1 });
    expect(onPointerUp).toHaveBeenCalledTimes(1);

    const hasPointerCapture = vi.fn<(pointerId: number) => boolean>().mockReturnValue(true);
    Object.defineProperty(canvas, 'hasPointerCapture', {
      configurable: true,
      value: hasPointerCapture,
    });
    fireEvent.pointerLeave(canvas, { pointerId: 1 });
    expect(onPointerUp).toHaveBeenCalledTimes(1);
    expect(hasPointerCapture).toHaveBeenCalledTimes(1);

    hasPointerCapture.mockReturnValue(false);
    fireEvent.pointerLeave(canvas, { pointerId: 1 });
    expect(onPointerUp).toHaveBeenCalledTimes(2);

    rerender(<InteractiveCanvas {...propsFor(el, { onPointerUp })} />);
  });

  it('keeps the interactive surface focusable, hit-testable and inert to touch scroll', () => {
    const el = container();
    renderCanvas(el);

    const canvas = screen.getByLabelText('Drawing canvas') as HTMLCanvasElement;
    expect(canvas.style.zIndex).toBe('2');
    expect(canvas.style.pointerEvents).toBe('auto');
    expect(canvas.style.touchAction).toBe('none');
    expect(canvas.className).toBe('canvas-surface absolute inset-0');
  });
});
