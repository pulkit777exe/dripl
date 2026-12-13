import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockCanvasContext } from '@dripl/test-utils';

import {
  renderStaticScene,
  resetElementBitmapCacheForTest,
  type StaticSceneViewport,
} from '../staticScene';

function renderGrid(
  ctx: CanvasRenderingContext2D,
  options: { zoom: number; gridSize: number }
): Array<readonly [number, number]> {
  const moveTo = vi.spyOn(ctx, 'moveTo');
  const viewport: StaticSceneViewport = { x: 0, y: 0, width: 800, height: 600, zoom: options.zoom };
  renderStaticScene(
    {
      getContext: () => ctx,
      width: 800,
      height: 600,
      style: {},
    } as unknown as HTMLCanvasElement,
    [],
    viewport,
    {
      gridEnabled: true,
      gridSize: options.gridSize,
      zoom: options.zoom,
      theme: 'light',
      dpr: 1,
    }
  );
  const norm = (v: number): number => v + 0;
  return moveTo.mock.calls.map(args => [norm(args[0]), norm(args[1])] as const);
}

beforeEach(() => {
  resetElementBitmapCacheForTest();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('grid coarsening', () => {
  it('draws every grid line at normal zoom', () => {
    const ctx = createMockCanvasContext();

    const lines = renderGrid(ctx, { zoom: 1, gridSize: 20 });

    expect(lines).toHaveLength(72);
    expect(lines[0]).toEqual([0, 0]);
    expect(lines[40]).toEqual([800, 0]);
    expect(lines[41]).toEqual([0, 0]);
  });

  it('coarsens the step when cells compress past 10 CSS px', () => {
    const ctx = createMockCanvasContext();

    const lines = renderGrid(ctx, { zoom: 0.1, gridSize: 20 });

    expect(lines).toHaveLength(142);
    expect(lines[1]?.[0]).toBe(100);
    expect(lines[80]?.[0]).toBe(8000);
  });

  it('keeps coarsened lines on the grid alignment', () => {
    const ctx = createMockCanvasContext();

    const lines = renderGrid(ctx, { zoom: 0.1, gridSize: 20 });
    const verticals = lines.slice(0, 81);

    for (const [x] of verticals) {
      expect(x % 100).toBe(0);
    }
  });

  it('leaves the zoomed-in grid untouched', () => {
    const ctx = createMockCanvasContext();

    const lines = renderGrid(ctx, { zoom: 2, gridSize: 20 });

    expect(lines).toHaveLength(37);
    expect(lines[1]?.[0]).toBe(20);
  });

  it('draws nothing for degenerate grid input instead of hanging', () => {
    const ctx = createMockCanvasContext();

    const lines = renderGrid(ctx, { zoom: 1, gridSize: 0 });

    expect(lines).toHaveLength(0);
  });
});
