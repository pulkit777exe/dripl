import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps, RefObject } from 'react';
import type { DriplElement } from '@dripl/common';
import type { StaticSceneFrameStats } from '@dripl/element/staticScene';

type ObserverCallback = () => void;

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  callback: ObserverCallback;
  observed: Element[] = [];
  disconnected = false;

  constructor(callback: ObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe(el: Element) {
    this.observed.push(el);
  }

  unobserve = vi.fn();
  disconnect = vi.fn(() => {
    this.disconnected = true;
  });
}

const statHooks = vi.hoisted(() => ({
  invalidateCalls: 0,
  bitmapCache: { entries: 0, trackedBytes: 0 },
  getInvalidateCallCount: vi.fn(() => statHooks.invalidateCalls),
  resetInvalidateCallCount: vi.fn(),
  getElementBitmapCacheStatsForTest: vi.fn(() => statHooks.bitmapCache),
}));

vi.mock('@dripl/element/staticScene', () => ({
  renderStaticScene: vi.fn(),
  getInvalidateCallCount: statHooks.getInvalidateCallCount,
  resetInvalidateCallCount: statHooks.resetInvalidateCallCount,
  getElementBitmapCacheStatsForTest: statHooks.getElementBitmapCacheStatsForTest,
}));

import StaticCanvas from '@/components/canvas/StaticCanvas';
import { renderStaticScene } from '@dripl/element/staticScene';

type StaticCanvasProps = ComponentProps<typeof StaticCanvas>;
type Viewport = StaticCanvasProps['viewport'];
type SceneConfig = Parameters<typeof renderStaticScene>[3];
type DrawViewport = Parameters<typeof renderStaticScene>[2];

const draw = vi.mocked(renderStaticScene);

function createElement(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    strokeColor: '#000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    updated: 1700000000000,
  } as DriplElement;
}

function viewport(overrides: Partial<Viewport> = {}): Viewport {
  return { x: 0, y: 0, zoom: 1, width: 800, height: 600, ...overrides };
}

function frameStats(overrides: Partial<StaticSceneFrameStats> = {}): StaticSceneFrameStats {
  return {
    candidates: 0,
    elementsDrawn: 0,
    bitmapsGenerated: 0,
    bitmapsReused: 0,
    elementsSkipped: 0,
    bitmapsDeferred: 0,
    ...overrides,
  };
}

function drawFrame() {
  act(() => {
    vi.advanceTimersToNextFrame();
  });
}

function drainFrames() {
  act(() => {
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
  });
}

function lastConfig(): SceneConfig {
  const call = draw.mock.calls.at(-1);
  if (!call) throw new Error('renderStaticScene was never called');
  return call[3];
}

function lastDrawViewport(): DrawViewport {
  const call = draw.mock.calls.at(-1);
  if (!call) throw new Error('renderStaticScene was never called');
  return call[2];
}

function canvasElement(): HTMLCanvasElement {
  const canvas = document.querySelector('canvas');
  if (!canvas) throw new Error('no canvas was rendered');
  return canvas;
}

function measuredContainer(width: () => number, height: number): HTMLDivElement {
  const container = document.createElement('div');
  Object.defineProperty(container, 'offsetWidth', { configurable: true, get: width });
  Object.defineProperty(container, 'offsetHeight', { configurable: true, value: height });
  return container;
}

function asContainerRef(container: HTMLDivElement): RefObject<HTMLDivElement> {
  return { current: container };
}

type PerfWindow = Window & {
  __driplStaticFrames?: StaticSceneFrameStats[];
  __driplInvalidateCalls?: number;
  __driplResetInvalidate?: () => void;
  __driplBitmapCache?: { entries: number; trackedBytes: number };
};

const perfWindow = window as PerfWindow;

function clearPerfWindow() {
  delete perfWindow.__driplStaticFrames;
  delete perfWindow.__driplInvalidateCalls;
  delete perfWindow.__driplResetInvalidate;
  delete perfWindow.__driplBitmapCache;
}

beforeEach(() => {
  vi.useFakeTimers();
  draw.mockClear();
  MockResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
  statHooks.invalidateCalls = 0;
  statHooks.bitmapCache = { entries: 0, trackedBytes: 0 };
  clearPerfWindow();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearPerfWindow();
});

describe('StaticCanvas frame statistics', () => {
  it('records a frame on the window once the draw reports one', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();

    expect(perfWindow.__driplStaticFrames).toBeUndefined();
    act(() => lastConfig().onFrameStats?.(frameStats({ candidates: 3, elementsDrawn: 3 })));

    expect(perfWindow.__driplStaticFrames).toHaveLength(1);
    expect(perfWindow.__driplStaticFrames?.[0]).toMatchObject({ candidates: 3, elementsDrawn: 3 });
  });

  it('publishes the live invalidate count, the reset hook and the bitmap totals', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();

    statHooks.invalidateCalls = 12;
    statHooks.bitmapCache = { entries: 4, trackedBytes: 2048 };
    act(() => lastConfig().onFrameStats?.(frameStats()));

    expect(statHooks.getInvalidateCallCount).toHaveBeenCalled();
    expect(perfWindow.__driplInvalidateCalls).toBe(12);
    expect(perfWindow.__driplBitmapCache).toEqual({ entries: 4, trackedBytes: 2048 });
    expect(perfWindow.__driplResetInvalidate).toBe(statHooks.resetInvalidateCallCount);
  });

  it('caps the recorded history at 300 entries, discarding the oldest', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();
    const config = lastConfig();

    for (let i = 0; i < 305; i += 1) {
      act(() => config.onFrameStats?.(frameStats({ candidates: i })));
    }

    const frames = perfWindow.__driplStaticFrames ?? [];
    expect(frames).toHaveLength(300);
    expect(frames[0]?.candidates).toBe(5);
    expect(frames.at(-1)?.candidates).toBe(304);
  });

  it('schedules a follow-up frame while elements are deferred, then settles', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    act(() => lastConfig().onFrameStats?.(frameStats({ bitmapsDeferred: 2 })));
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(2);

    act(() => lastConfig().onFrameStats?.(frameStats({ bitmapsDeferred: 0 })));
    drainFrames();
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('appends to one history array across successive frames', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();
    const config = lastConfig();

    act(() => config.onFrameStats?.(frameStats({ candidates: 1 })));
    const firstRef = perfWindow.__driplStaticFrames;
    act(() => config.onFrameStats?.(frameStats({ candidates: 2 })));

    expect(perfWindow.__driplStaticFrames).toBe(firstRef);
    expect(firstRef?.map(f => f.candidates)).toEqual([1, 2]);
  });
});

describe('StaticCanvas canvas sizing', () => {
  it('sizes the canvas from the container when a containerRef is supplied', () => {
    const containerRef = asContainerRef(measuredContainer(() => 640, 480));

    render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport()}
        theme="light"
      />
    );
    drawFrame();

    const canvas = canvasElement();
    expect(canvas.style.width).toBe('640px');
    expect(canvas.style.height).toBe('480px');
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(480);
    expect(lastDrawViewport()).toMatchObject({ width: 640, height: 480 });
  });

  it('falls back to the viewport size when no container is supplied', () => {
    render(
      <StaticCanvas
        elements={[createElement('el-1')]}
        viewport={viewport({ width: 320, height: 240 })}
        theme="light"
      />
    );
    drawFrame();

    expect(canvasElement().style.width).toBe('320px');
    expect(canvasElement().style.height).toBe('240px');
  });

  it('clamps a zero-sized container to a 1x1 canvas', () => {
    vi.stubGlobal('innerWidth', 0);
    vi.stubGlobal('innerHeight', 0);
    const containerRef = asContainerRef(measuredContainer(() => 0, 0));

    render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport({ width: 0, height: 0 })}
        theme="light"
      />
    );
    drawFrame();

    const canvas = canvasElement();
    expect(canvas.style.width).toBe('1px');
    expect(canvas.style.height).toBe('1px');
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
    expect(lastDrawViewport()).toMatchObject({ width: 1, height: 1 });
  });

  it('falls through a zero container measurement to the viewport', () => {
    const containerRef = asContainerRef(measuredContainer(() => 0, 0));

    render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport({ width: 200, height: 100 })}
        theme="light"
      />
    );
    drawFrame();

    expect(canvasElement().style.width).toBe('200px');
    expect(canvasElement().style.height).toBe('100px');
  });

  it('observes the container with a ResizeObserver', () => {
    const containerRef = asContainerRef(measuredContainer(() => 500, 400));

    render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport()}
        theme="light"
      />
    );

    expect(MockResizeObserver.instances).toHaveLength(1);
    expect(MockResizeObserver.instances[0]?.observed).toEqual([
      expect.any(HTMLDivElement) as HTMLDivElement,
    ]);
    expect(MockResizeObserver.instances[0]?.observed[0]).toBe(containerRef.current);
  });

  it('removes the exact resize listener it registered, on unmount', () => {
    const containerRef = asContainerRef(measuredContainer(() => 500, 400));
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const { unmount } = render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport()}
        theme="light"
      />
    );
    drawFrame();

    const registered = addSpy.mock.calls.find(([type]) => type === 'resize');
    expect(registered).toBeDefined();
    unmount();

    const removed = removeSpy.mock.calls.filter(([type]) => type === 'resize');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.[1]).toBe(registered?.[1]);
  });

  it('re-sizes and redraws on a window resize', () => {
    let width = 500;
    const containerRef = asContainerRef(measuredContainer(() => width, 400));

    render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport()}
        theme="light"
      />
    );
    drawFrame();
    expect(draw).toHaveBeenCalledTimes(1);

    width = 900;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    drawFrame();

    expect(canvasElement().style.width).toBe('900px');
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it('disconnects the observer and stops redrawing after unmount', () => {
    const containerRef = asContainerRef(measuredContainer(() => 500, 400));

    const { unmount } = render(
      <StaticCanvas
        containerRef={containerRef}
        elements={[createElement('el-1')]}
        viewport={viewport()}
        theme="light"
      />
    );
    drawFrame();
    const observer = MockResizeObserver.instances[0];
    unmount();

    expect(observer?.disconnected).toBe(true);

    draw.mockClear();
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    drainFrames();
    expect(draw).not.toHaveBeenCalled();
  });
});

describe('StaticCanvas surface styling', () => {
  it('keeps the surface inert to pointer events via class and style', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);

    const canvas = canvasElement();
    expect(canvas.className).toBe('canvas-surface pointer-events-none');
    expect(canvas.style.pointerEvents).toBe('none');
  });

  it('pins the layer stacking and positioning, and leaves smoothing on', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);

    const canvas = canvasElement();
    expect(canvas.style.position).toBe('absolute');
    expect(canvas.style.top).toBe('0px');
    expect(canvas.style.left).toBe('0px');
    expect(canvas.style.zIndex).toBe('1');
    expect(canvas.style.imageRendering).toBe('auto');
  });

  it('disables touch gestures on the surface', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);

    expect(canvasElement().style.touchAction).toBe('none');
  });
});

describe('StaticCanvas draw guards', () => {
  it('skips the draw when a retained callback fires after unmount', () => {
    const { unmount } = render(
      <StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />
    );
    drawFrame();

    const config = lastConfig();
    unmount();
    draw.mockClear();

    act(() => config.onAssetLoad?.());
    drainFrames();

    expect(draw).not.toHaveBeenCalled();
  });
});

describe('StaticCanvas draw configuration', () => {
  it('applies the documented defaults for the optional props', () => {
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();

    expect(lastConfig()).toMatchObject({
      gridEnabled: false,
      gridSize: 20,
      shouldCacheIgnoreZoom: false,
      theme: 'light',
    });
  });

  it('forwards the explicit overrides into the draw config', () => {
    render(
      <StaticCanvas
        elements={[createElement('el-1')]}
        visibleElements={[createElement('el-2')]}
        viewport={viewport({ x: 12, y: 34, zoom: 2.5 })}
        gridEnabled
        gridSize={40}
        theme="dark"
        shouldCacheIgnoreZoom
      />
    );
    drawFrame();

    expect(lastConfig()).toMatchObject({
      gridEnabled: true,
      gridSize: 40,
      shouldCacheIgnoreZoom: true,
      theme: 'dark',
      zoom: 2.5,
    });
    expect(lastDrawViewport()).toMatchObject({ x: 12, y: 34, zoom: 2.5 });
  });

  it('forwards the device pixel ratio into the draw config', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    render(<StaticCanvas elements={[createElement('el-1')]} viewport={viewport()} theme="light" />);
    drawFrame();

    expect(lastConfig()).toMatchObject({ dpr: 2 });
  });
});
