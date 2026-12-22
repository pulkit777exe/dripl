import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

import { useCanvasWheel } from '@/hooks/canvas/useCanvasWheel';
import { useCanvasStore } from '@/lib/store';
import { wheelZoomFactor, zoomToCursor, DEFAULT_ZOOM_SETTINGS } from '@/utils/zoomUtils';

function Harness({ containerRef }: { containerRef: React.RefObject<HTMLDivElement> }) {
  useCanvasWheel({ containerRef, containerReady: true });
  return null;
}

let pendingFrames: FrameRequestCallback[] = [];

function flushFrames(): void {
  const due = pendingFrames;
  pendingFrames = [];
  act(() => {
    for (const cb of due) cb(0);
  });
}

function wheel(
  element: HTMLElement,
  init: {
    deltaX?: number;
    deltaY?: number;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    clientX?: number;
    clientY?: number;
  }
) {
  const event = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaX: init.deltaX ?? 0,
    deltaY: init.deltaY ?? 0,
    ctrlKey: init.ctrlKey ?? false,
    shiftKey: init.shiftKey ?? false,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
  });
  element.dispatchEvent(event);
  return event;
}

describe('useCanvasWheel', () => {
  let container: HTMLDivElement;
  let containerRef: React.RefObject<HTMLDivElement>;
  let mounted: ReturnType<typeof render>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    containerRef = { current: container };
    vi.useFakeTimers();
    pendingFrames = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      pendingFrames.push(cb);
      return pendingFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {
      pendingFrames = [];
    });
    useCanvasStore.setState({ panX: 0, panY: 0, zoom: 1, wheelZoom: true });
    mounted = render(<Harness containerRef={containerRef} />);
  });

  afterEach(() => {
    mounted.unmount();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('zooms in on scroll up, anchored at the cursor', () => {
    wheel(container, { deltaY: -100, clientX: 400, clientY: 300 });
    flushFrames();
    const { zoom, panX, panY } = useCanvasStore.getState();
    expect(zoom).toBeCloseTo(wheelZoomFactor(-100), 10);
    expect((400 - panX) / zoom).toBeCloseTo(400, 9);
    expect((300 - panY) / zoom).toBeCloseTo(300, 9);
  });

  it('zooms out on scroll down', () => {
    wheel(container, { deltaY: 100, clientX: 400, clientY: 300 });
    flushFrames();
    const { zoom } = useCanvasStore.getState();
    expect(zoom).toBeLessThan(1);
    expect(zoom).toBeCloseTo(wheelZoomFactor(100), 10);
  });

  it('zooms with ctrl held exactly like a plain scroll (trackpad pinch path)', () => {
    wheel(container, { deltaY: -20, ctrlKey: true, clientX: 50, clientY: 60 });
    flushFrames();
    const { zoom, panX, panY } = useCanvasStore.getState();
    expect(zoom).toBeCloseTo(wheelZoomFactor(-20), 10);
    expect((50 - panX) / zoom).toBeCloseTo(50, 9);
    expect((60 - panY) / zoom).toBeCloseTo(60, 9);
  });

  it('clamps at the zoom limits without drifting the anchor', () => {
    useCanvasStore.setState({ zoom: 20, panX: 0, panY: 0 });
    wheel(container, { deltaY: -500, clientX: 400, clientY: 300 });
    flushFrames();
    const { zoom, panX, panY } = useCanvasStore.getState();
    expect(zoom).toBe(20);
    expect(panX).toBe(0);
    expect(panY).toBe(0);
  });

  it('pans horizontally when shift is held, without zooming', () => {
    wheel(container, { deltaY: 100, shiftKey: true });
    flushFrames();
    const { zoom, panX, panY } = useCanvasStore.getState();
    expect(zoom).toBe(1);
    expect(panX).toBe(-150);
    expect(panY).toBe(0);
  });

  it('ignores sub-pixel noise without touching state', () => {
    const event = wheel(container, { deltaY: 0.2 });
    expect(event.defaultPrevented).toBe(false);
    expect(useCanvasStore.getState().zoom).toBe(1);
  });

  it('pans on horizontal-only scrolls', () => {
    const event = wheel(container, { deltaX: 50 });
    flushFrames();
    expect(event.defaultPrevented).toBe(true);
    const { panX, zoom } = useCanvasStore.getState();
    expect(panX).toBeLessThan(0);
    expect(zoom).toBe(1);
  });

  it('applies the viewport once per frame, not once per event', () => {
    let viewportWrites = 0;
    const unsubscribe = useCanvasStore.subscribe((state, previous) => {
      if (
        state.zoom !== previous.zoom ||
        state.panX !== previous.panX ||
        state.panY !== previous.panY
      ) {
        viewportWrites += 1;
      }
    });

    for (let i = 0; i < 30; i++) {
      wheel(container, { deltaY: -20, clientX: 400, clientY: 300 });
    }

    expect(viewportWrites).toBe(0);

    flushFrames();

    expect(viewportWrites).toBe(1);
    unsubscribe();
  });

  it('lands on the same viewport as applying every event separately', () => {
    const deltas = [-20, -35, -140, -12, -48, -7];

    for (const deltaY of deltas) {
      wheel(container, { deltaY, clientX: 400, clientY: 300 });
    }
    flushFrames();

    const { zoom, panX, panY } = useCanvasStore.getState();

    let reference = { zoom: 1, panX: 0, panY: 0 };
    for (const deltaY of deltas) {
      reference = zoomToCursor(
        reference,
        400,
        300,
        wheelZoomFactor(deltaY),
        DEFAULT_ZOOM_SETTINGS.minZoom,
        DEFAULT_ZOOM_SETTINGS.maxZoom
      );
    }

    expect(zoom).toBeCloseTo(reference.zoom, 12);
    expect(panX).toBeCloseTo(reference.panX, 9);
    expect(panY).toBeCloseTo(reference.panY, 9);
  });

  it('does not lose a large fast flick to the per-event clamp', () => {
    for (let i = 0; i < 6; i++) {
      wheel(container, { deltaY: -140, clientX: 400, clientY: 300 });
    }
    flushFrames();

    const { zoom } = useCanvasStore.getState();

    expect(zoom).toBeCloseTo(Math.pow(wheelZoomFactor(-140), 6), 12);
    expect(zoom).toBeGreaterThan(wheelZoomFactor(-140));
  });

  it('discards sub-pixel events instead of accumulating them into the frame', () => {
    for (let i = 0; i < 40; i++) {
      wheel(container, { deltaY: 0.2, clientX: 400, clientY: 300 });
    }
    flushFrames();

    const { zoom, panX } = useCanvasStore.getState();
    expect(zoom).toBe(1);
    expect(panX).toBe(0);
  });

  it('sums every panning event in the frame rather than keeping only the last', () => {
    const deltas = [-30, -45, -25, -60];

    for (const deltaY of deltas) {
      wheel(container, { deltaY, shiftKey: true });
    }
    flushFrames();

    const { panX, zoom } = useCanvasStore.getState();
    const total = deltas.reduce((sum, d) => sum + d, 0);

    expect(panX).toBeCloseTo(-total * 1.5, 9);
    expect(Math.abs(panX)).toBeGreaterThan(Math.abs(-deltas[deltas.length - 1]! * 1.5));
    expect(zoom).toBe(1);
  });

  it('clears the gesture flag once the gesture goes quiet', () => {
    wheel(container, { deltaY: -100, clientX: 400, clientY: 300 });
    flushFrames();
    expect(useCanvasStore.getState().shouldCacheIgnoreZoom).toBe(true);

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(useCanvasStore.getState().shouldCacheIgnoreZoom).toBe(true);

    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(useCanvasStore.getState().shouldCacheIgnoreZoom).toBe(false);
  });

  it('settles the earlier half when a gesture switches between zoom and pan mid-frame', () => {
    wheel(container, { deltaY: -100, clientX: 400, clientY: 300 });
    expect(useCanvasStore.getState().zoom).toBe(1);

    wheel(container, { deltaY: -50, shiftKey: true });
    expect(useCanvasStore.getState().zoom).toBeCloseTo(wheelZoomFactor(-100), 12);

    const panAfterZoom = useCanvasStore.getState().panX;
    expect(panAfterZoom).not.toBe(0);

    flushFrames();

    const { zoom, panX } = useCanvasStore.getState();
    expect(zoom).toBeCloseTo(wheelZoomFactor(-100), 12);
    expect(panX).toBeCloseTo(panAfterZoom - -50 * 1.5, 9);
  });

  it('prevents the default scroll so the page does not move', () => {
    const event = wheel(container, { deltaY: 200 });
    expect(event.defaultPrevented).toBe(true);
  });

  it('removes its listener and gesture timer on unmount', () => {
    vi.useFakeTimers();
    wheel(container, { deltaY: -100 });
    flushFrames();
    mounted.unmount();
    vi.runAllTimers();
    const zoomAfter = useCanvasStore.getState().zoom;
    wheel(container, { deltaY: -100 });
    flushFrames();
    expect(useCanvasStore.getState().zoom).toBe(zoomAfter);
  });
});
