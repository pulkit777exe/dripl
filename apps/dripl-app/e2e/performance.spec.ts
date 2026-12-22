import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { DEFAULT_ZOOM_SETTINGS, wheelZoomFactor } from '../utils/zoomUtils';

const writeStdout = (message: string): void => {
  process.stdout.write(`${message}\n`);
};

type BrowserPerformanceSample = {
  type: string;
  name: string;
  startTime: number;
  duration: number;
  attribution?: Array<{
    name: string;
    sourceURL: string;
    sourceFunctionName: string;
    duration: number;
  }>;
};

type BrowserPerformanceSnapshot = {
  samples: BrowserPerformanceSample[];
  measures: BrowserPerformanceSample[];
};

type PerformanceWindow = Window & {
  __driplPerformance?: {
    snapshot: () => BrowserPerformanceSnapshot;
    clear: () => void;
  };
};

type FrameCadence = {
  frames: number;
  medianDeltaMs: number;
  p95DeltaMs: number;
  maxDeltaMs: number;
  over20ms: number;
  over33ms: number;
};

type FrameWindow = Window & {
  __driplFrames?: number[];
  __driplSampling?: boolean;
};

type StaticFrameStats = {
  candidates: number;
  elementsDrawn: number;
  bitmapsGenerated: number;
  bitmapsReused: number;
  elementsSkipped: number;
  bitmapsDeferred: number;
  setupMs?: number;
  generateMs?: number;
  blitMs?: number;
  directMs?: number;
};

type StatsWindow = Window & {
  __driplStaticFrames?: StaticFrameStats[];
  __driplInvalidateCalls?: number;
  __driplResetInvalidate?: () => void;
  __driplBitmapCache?: { entries: number; trackedBytes: number };
};

type StaticFrameSummary = {
  frames: number;
  maxDrawn: number;
  maxBitmapsNew: number;
  totalBitmapsNew: number;
  totalBitmapsDeferred: number;
  framesDrawingNothing: number;
};

async function clearStaticFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as StatsWindow;
    target.__driplStaticFrames = [];
    target.__driplResetInvalidate?.();
  });
}

async function describeWorstFrame(page: Page): Promise<string> {
  const worst = await page.evaluate(() => {
    const frames = (window as StatsWindow).__driplStaticFrames ?? [];
    if (frames.length === 0) return null;
    let worstFrame = frames[0]!;
    let worstCost = -1;
    for (const frame of frames) {
      const cost =
        (frame.setupMs ?? 0) +
        (frame.generateMs ?? 0) +
        (frame.blitMs ?? 0) +
        (frame.directMs ?? 0);
      if (cost > worstCost) {
        worstCost = cost;
        worstFrame = frame;
      }
    }
    return {
      drawn: worstFrame.elementsDrawn,
      newBitmaps: worstFrame.bitmapsGenerated,
      reused: worstFrame.bitmapsReused,
      setupMs: worstFrame.setupMs ?? 0,
      generateMs: worstFrame.generateMs ?? 0,
      blitMs: worstFrame.blitMs ?? 0,
      directMs: worstFrame.directMs ?? 0,
    };
  });
  if (!worst) return '';
  return (
    `    worst frame: drawn=${worst.drawn} newBitmaps=${worst.newBitmaps} ` +
    `reused=${worst.reused} | setup=${worst.setupMs.toFixed(1)}ms ` +
    `generate=${worst.generateMs.toFixed(1)}ms blit=${worst.blitMs.toFixed(1)}ms ` +
    `direct=${worst.directMs.toFixed(1)}ms`
  );
}

async function readInvalidateCalls(page: Page): Promise<number> {
  return page.evaluate(() => (window as StatsWindow).__driplInvalidateCalls ?? 0);
}

async function readBitmapCache(page: Page): Promise<{ entries: number; trackedBytes: number }> {
  return page.evaluate(
    () => (window as StatsWindow).__driplBitmapCache ?? { entries: 0, trackedBytes: 0 }
  );
}

async function summarizeStaticFrames(page: Page): Promise<StaticFrameSummary | null> {
  return page.evaluate(() => {
    const frames = (window as StatsWindow).__driplStaticFrames ?? [];
    if (frames.length === 0) return null;
    return {
      frames: frames.length,
      maxDrawn: Math.max(...frames.map(f => f.elementsDrawn)),
      maxBitmapsNew: Math.max(...frames.map(f => f.bitmapsGenerated)),
      totalBitmapsNew: frames.reduce((sum, f) => sum + f.bitmapsGenerated, 0),
      totalBitmapsDeferred: frames.reduce((sum, f) => sum + f.bitmapsDeferred, 0),
      framesDrawingNothing: frames.filter(f => f.elementsDrawn === 0).length,
    };
  });
}

function describeStaticFrames(summary: StaticFrameSummary | null): string {
  if (!summary) return '';
  return (
    `    static frames: n=${summary.frames} maxDrawn=${summary.maxDrawn} ` +
    `maxBitmapsNew=${summary.maxBitmapsNew} totalBitmapsNew=${summary.totalBitmapsNew} ` +
    `deferred=${summary.totalBitmapsDeferred} emptyFrames=${summary.framesDrawingNothing}`
  );
}

async function layerInk(page: Page): Promise<Array<{ layer: string; ink: number }>> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[data-layer]')).map(canvas => {
      const layer = canvas.dataset.layer ?? 'unknown';
      const ctx = canvas.getContext('2d');
      if (!ctx) return { layer, ink: -1 };
      const { width, height } = canvas;
      if (!width || !height) return { layer, ink: -1 };
      const data = ctx.getImageData(0, 0, width, height).data;
      let ink = 0;
      for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 8) ink += 1;
      return { layer, ink };
    })
  );
}

const SCENE_SIZES = (process.env.PERF_SCENE_SIZES ?? '1000,5000')
  .split(',')
  .map(value => Number(value.trim()))
  .filter(value => Number.isInteger(value) && value > 0);

const MAX_NEW_BITMAPS_PER_FRAME = 100;

function buildScene(): string {
  return JSON.stringify({
    userPreferences: {
      theme: 'light',
      zoom: 1,
      panX: 0,
      panY: 0,
      currentStrokeColor: '#1e1e1e',
      currentBackgroundColor: 'transparent',
      currentStrokeWidth: 2,
      currentRoughness: 1,
      currentStrokeStyle: 'solid',
      currentFillStyle: 'hachure',
      activeTool: 'select',
    },
    elementStates: { elements: [] },
  });
}

function buildElements(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `perf-element-${index}`,
    type: 'rectangle',
    x: (index % 100) * 140,
    y: Math.floor(index / 100) * 100,
    width: 100,
    height: 70,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    locked: false,
    version: 1,
    versionNonce: 1,
  }));
}

async function persistedElementCount(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dripl-canvas', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise<{ elements?: unknown[] } | undefined>((resolve, reject) => {
      const tx = db.transaction('canvas-rooms', 'readonly');
      const get = tx.objectStore('canvas-rooms').get('local-canvas');
      get.onsuccess = () => resolve(get.result as { elements?: unknown[] } | undefined);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return Array.isArray(record?.elements) ? record.elements.length : 0;
  });
}

async function openSeededCanvas(page: Page, count: number): Promise<void> {
  await page.goto('/login');
  await page.evaluate(
    async ({ elements, payload }) => {
      localStorage.setItem('dripl:local-canvas', payload);

      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('dripl-canvas', 1);
        open.onupgradeneeded = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('canvas-rooms')) {
            db.createObjectStore('canvas-rooms', { keyPath: 'roomId' });
          }
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('canvas-rooms', 'readwrite');
          tx.objectStore('canvas-rooms').put({
            roomId: 'local-canvas',
            elements,
            lastModified: Date.now(),
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    },
    { elements: buildElements(count), payload: buildScene() }
  );

  await page.goto('/canvas?perf=1');
  await page.waitForFunction(
    () => Boolean((window as PerformanceWindow).__driplPerformance?.snapshot().measures.length),
    undefined,
    { timeout: 60_000 }
  );
  await expect.poll(() => persistedElementCount(page), { timeout: 30_000 }).toBe(count);
}

async function canvasBox(page: Page) {
  const canvas = page.locator('canvas[data-layer="interactive"]');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error('canvas has no layout box');
  return box;
}

function summarize(snapshot: BrowserPerformanceSnapshot, name: string): string {
  const durations = snapshot.measures
    .filter(measure => measure.name === name)
    .map(measure => measure.duration)
    .sort((a, b) => a - b);
  if (durations.length === 0) return `    ${name}: no samples`;
  const at = (fraction: number) =>
    durations[Math.min(durations.length - 1, Math.floor(durations.length * fraction))] ?? 0;
  return (
    `    ${name}: n=${durations.length} median=${at(0.5).toFixed(2)}ms ` +
    `p95=${at(0.95).toFixed(2)}ms max=${durations[durations.length - 1]!.toFixed(2)}ms`
  );
}

function describeSnapshot(snapshot: BrowserPerformanceSnapshot): string {
  const attribution = snapshot.samples
    .filter(sample => sample.type === 'long-animation-frame')
    .flatMap(sample => sample.attribution ?? [])
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 3)
    .map(
      script =>
        `      ${script.sourceFunctionName || script.name || 'anonymous'} ` +
        `${script.duration.toFixed(1)}ms (${script.sourceURL.split('/').pop() ?? ''})`
    );

  return [
    ...[...new Set(snapshot.measures.map(measure => measure.name))].map(name =>
      summarize(snapshot, name)
    ),
    `    observer samples: ${snapshot.samples.length}, long tasks: ${
      snapshot.samples.filter(sample => sample.type === 'longtask').length
    }, long animation frames: ${
      snapshot.samples.filter(sample => sample.type === 'long-animation-frame').length
    }`,
    ...(attribution.length > 0
      ? [`    slowest attributed scripts:\n${attribution.join('\n')}`]
      : []),
  ].join('\n');
}

async function zoomToFit(page: Page, centerX: number, centerY: number): Promise<void> {
  await page.mouse.move(centerX, centerY);
  const wheelDelta = 120;
  const steps = Math.ceil(
    Math.log(DEFAULT_ZOOM_SETTINGS.minZoom) / Math.log(wheelZoomFactor(wheelDelta))
  );
  for (let step = 0; step < steps; step += 1) {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, wheelDelta);
    await page.keyboard.up('Control');
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(250);
}

async function startFrameSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frameWindow = window as FrameWindow;
    frameWindow.__driplFrames = [];
    frameWindow.__driplSampling = true;
    const tick = (time: number) => {
      if (!frameWindow.__driplSampling) return;
      frameWindow.__driplFrames?.push(time);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopFrameSampler(page: Page): Promise<FrameCadence> {
  return page.evaluate(() => {
    const frameWindow = window as FrameWindow;
    frameWindow.__driplSampling = false;
    const times = frameWindow.__driplFrames ?? [];
    const deltas = times
      .slice(1)
      .map((time, index) => time - (times[index] as number))
      .sort((a, b) => a - b);
    const at = (fraction: number) =>
      deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * fraction))] ?? 0;
    return {
      frames: times.length,
      medianDeltaMs: Number(at(0.5).toFixed(2)),
      p95DeltaMs: Number(at(0.95).toFixed(2)),
      maxDeltaMs: Number((deltas[deltas.length - 1] ?? 0).toFixed(2)),
      over20ms: deltas.filter(delta => delta > 20).length,
      over33ms: deltas.filter(delta => delta > 33).length,
    };
  });
}

type Phase = 'load' | 'zoom-out' | 'pan' | 'freehand';

async function runPhase(page: Page, phase: Phase, centerX: number, centerY: number): Promise<void> {
  await page.evaluate(() => (window as PerformanceWindow).__driplPerformance?.clear());

  if (phase === 'zoom-out') {
    await zoomToFit(page, centerX, centerY);
    return;
  }

  if (phase === 'pan') {
    await page.mouse.move(centerX - 160, centerY);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(centerX + 160, centerY + 60, { steps: 12 });
    await page.mouse.up({ button: 'middle' });
    await page.waitForTimeout(300);
    return;
  }

  await page.keyboard.press('p');
  await page.mouse.move(centerX - 90, centerY + 90);
  await page.mouse.down();
  await page.mouse.move(centerX + 90, centerY + 10, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}

const PHASES: Phase[] = ['load', 'zoom-out', 'pan', 'freehand'];

test.describe('canvas performance evidence', () => {
  test.skip(
    !process.env.RUN_PERF_E2E,
    'Set RUN_PERF_E2E=true to collect browser performance evidence.'
  );

  test('records frame and input work for pan, zoom, and freehand', async ({
    page,
  }, testInfo: TestInfo) => {
    test.setTimeout(240_000);

    for (const count of SCENE_SIZES) {
      await openSeededCanvas(page, count);

      const result: Record<string, unknown> = { sceneElements: count };
      writeStdout(`scene=${count} elements (headless Chromium, dev build)`);

      const loadSnapshot = await page.evaluate(() =>
        (window as PerformanceWindow).__driplPerformance?.snapshot()
      );
      if (!loadSnapshot) throw new Error('performance snapshot unavailable');
      const loadStatic = loadSnapshot.measures
        .filter(measure => measure.name === 'canvas:static:frame')
        .map(measure => measure.duration);
      const loadStats = await summarizeStaticFrames(page);
      writeStdout(
        `  phase=load (cold, empty cache)\n${describeSnapshot(loadSnapshot)}\n` +
          `    cold static frames: n=${loadStatic.length} ` +
          `max=${(loadStatic.length ? Math.max(...loadStatic) : 0).toFixed(2)}ms\n` +
          describeStaticFrames(loadStats)
      );
      result.load = loadSnapshot;

      const box = await canvasBox(page);
      const centerX = box.x + box.width / 2;
      const centerY = box.y + box.height / 2;

      for (const phase of PHASES) {
        if (phase === 'load') continue;
        await clearStaticFrames(page);
        await startFrameSampler(page);
        await runPhase(page, phase, centerX, centerY);
        const cadence = await stopFrameSampler(page);
        const snapshot = await page.evaluate(() =>
          (window as PerformanceWindow).__driplPerformance?.snapshot()
        );
        if (!snapshot) throw new Error('performance snapshot unavailable');
        const frameStats = await summarizeStaticFrames(page);
        const ink = await layerInk(page);
        const invalidations = await readInvalidateCalls(page);
        const bitmapCache = await readBitmapCache(page);
        result[phase] = { snapshot, cadence, frameStats, ink, invalidations, bitmapCache };
        writeStdout(
          `  phase=${phase}\n${describeSnapshot(snapshot)}\n` +
            `    frame cadence: frames=${cadence.frames} median=${cadence.medianDeltaMs}ms ` +
            `p95=${cadence.p95DeltaMs}ms max=${cadence.maxDeltaMs}ms ` +
            `over20ms=${cadence.over20ms} over33ms=${cadence.over33ms}\n` +
            describeStaticFrames(frameStats) +
            `\n${await describeWorstFrame(page)}` +
            `\n    cache invalidations: ${invalidations}` +
            `\n    bitmap cache: entries=${bitmapCache.entries} ` +
            `bytes=${(bitmapCache.trackedBytes / (1024 * 1024)).toFixed(1)}MB` +
            `\n    layer ink: ${ink.map(l => `${l.layer}=${l.ink}`).join(' ')}`
        );

        if (frameStats && frameStats.maxDrawn > 0) {
          const staticInk = ink.find(sample => sample.layer === 'static')?.ink ?? -1;
          expect(staticInk, 'static layer blanked with a non-empty scene').toBeGreaterThan(0);
        }

        if (frameStats) {
          expect(
            frameStats.maxBitmapsNew,
            'a single static frame exceeded the bitmap allocation budget'
          ).toBeLessThanOrEqual(MAX_NEW_BITMAPS_PER_FRAME);
        }

        if (frameStats && frameStats.totalBitmapsDeferred > 0) {
          expect(frameStats.maxDrawn).toBeGreaterThan(frameStats.totalBitmapsDeferred / 10);
        }

        expect(snapshot.measures.some(measure => measure.name === 'canvas:static:frame')).toBe(
          true
        );
        await testInfo.attach(`canvas-performance-${count}-${phase}.json`, {
          body: JSON.stringify(result, null, 2),
          contentType: 'application/json',
        });
      }
    }
  });
});
