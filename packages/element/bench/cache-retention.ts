import type { DriplElement } from '@dripl/common';
import {
  getElementBitmapCacheStatsForTest,
  invalidateElementCache,
  renderStaticScene,
  resetElementBitmapCacheForTest,
} from '../src/staticScene';
import { createCountingHost } from './counting-canvas';
import { makeScene } from './scene';

const VIEWPORT = { x: 0, y: 0, width: 1280, height: 720, zoom: 0.27 } as const;

function config() {
  return {
    gridEnabled: false,
    gridSize: 20,
    zoom: VIEWPORT.zoom,
    theme: 'light' as const,
    dpr: 1,
  };
}

function frame(
  host: ReturnType<typeof createCountingHost>,
  elements: DriplElement[]
): { generated: number; reused: number; deferred: number; drawn: number; skipped: number } {
  let stats = { generated: 0, reused: 0, deferred: 0, drawn: 0, skipped: 0 };
  renderStaticScene(host.canvas, elements, VIEWPORT, {
    ...config(),
    elements,
    visibleElements: elements,
    maxNewBitmapsPerFrame: 100_000,
    onFrameStats: frame_ => {
      stats = {
        generated: frame_.bitmapsGenerated,
        reused: frame_.bitmapsReused,
        deferred: frame_.bitmapsDeferred,
        drawn: frame_.elementsDrawn,
        skipped: frame_.elementsSkipped,
      };
    },
  });
  return stats;
}

function reObject(elements: readonly DriplElement[]): DriplElement[] {
  return elements.map(element => ({ ...element }));
}

function line(label: string, values: Record<string, unknown>): void {
  process.stdout.write(`${label.padEnd(46)} ${JSON.stringify(values)}\n`);
}

function main(): void {
  const flagIndex = process.argv.indexOf('--cycles');
  const cycles = flagIndex === -1 ? 5 : Number(process.argv[flagIndex + 1]);
  resetElementBitmapCacheForTest();
  const host = createCountingHost({ width: VIEWPORT.width, height: VIEWPORT.height });

  try {
    const scene = makeScene(1200, 'mixed');
    let current = scene;

    const first = frame(host, current);
    const afterFirst = getElementBitmapCacheStatsForTest();
    line('after frame 1 (cold)', {
      ...first,
      ...afterFirst,
      bytesPerEntry: Math.round(afterFirst.trackedBytes / afterFirst.entries),
    });

    for (let cycle = 1; cycle <= cycles; cycle += 1) {
      current = reObject(current);
      const drawn = frame(host, current);
      const stats = getElementBitmapCacheStatsForTest();
      line(`after re-object cycle ${cycle}`, {
        ...drawn,
        ...stats,
        entriesBeyondViewport: stats.entries - afterFirst.entries,
        bytesBeyondViewportMB: Math.round(
          (stats.trackedBytes - afterFirst.trackedBytes) / (1024 * 1024)
        ),
      });
    }

    const saturated = frame(host, current);
    line('saturated, same array (frame A)', {
      ...saturated,
      ...getElementBitmapCacheStatsForTest(),
    });
    for (let repeat = 0; repeat < 3; repeat += 1) {
      const steady = frame(host, current);
      line(`saturated, same array (steady ${repeat})`, {
        ...steady,
        ...getElementBitmapCacheStatsForTest(),
      });
    }

    const beforeClear = getElementBitmapCacheStatsForTest();
    resetElementBitmapCacheForTest();
    line('after resetElementBitmapCacheForTest()', getElementBitmapCacheStatsForTest());
    line('bytes released by the reset', {
      mb: Math.round(beforeClear.trackedBytes / (1024 * 1024)),
    });

    current = reObject(current);
    frame(host, current);
    const beforeInvalidate = getElementBitmapCacheStatsForTest();
    current.forEach(element => invalidateElementCache(element.id));
    line('after invalidating every id', getElementBitmapCacheStatsForTest());
    line('bytes released by invalidating every id', {
      mb: Math.round(beforeInvalidate.trackedBytes / (1024 * 1024)),
    });
  } finally {
    host.dispose();
    resetElementBitmapCacheForTest();
  }
}

main();
