import type { DriplElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';
import {
  getElementBitmapCacheStatsForTest,
  renderStaticScene,
  resetElementBitmapCacheForTest,
  type StaticSceneFrameStats,
} from '../src/staticScene';
import { createCountingHost } from './counting-canvas';
import { makeScene } from './scene';
import { measureGc } from './gc-probe';

const VIEW = { width: 1280, height: 720 } as const;
const ZOOM = 0.27;
const PADDING = 20;

function cull(elements: readonly DriplElement[], y: number): DriplElement[] {
  const left = -PADDING;
  const top = -y / ZOOM - PADDING;
  const right = left + VIEW.width / ZOOM + PADDING * 2;
  const bottom = top + VIEW.height / ZOOM + PADDING * 2;
  const visible: DriplElement[] = [];
  for (const element of elements) {
    if (element.isDeleted) continue;
    const bounds = getElementBounds(element);
    if (
      bounds.x + bounds.width < left ||
      bounds.x > right ||
      bounds.y + bounds.height < top ||
      bounds.y > bottom
    ) {
      continue;
    }
    visible.push(element);
  }
  return visible;
}

interface Step {
  label: string;
  panY: number;
}

interface StepOutcome {
  frames: number;
  candidates: number;
  reusedFirstFrame: number;
  generatedTotal: number;
  entries: number;
  mb: number;
}

function run(steps: Step[], elements: DriplElement[]): void {
  resetElementBitmapCacheForTest();
  const host = createCountingHost({ width: VIEW.width, height: VIEW.height });
  let previouslyDrawn: Set<string> = new Set();
  let unexplainedRegenerations = 0;

  try {
    for (const step of steps) {
      const visible = cull(elements, step.panY);
      const viewport = { x: 0, y: step.panY, ...VIEW, zoom: ZOOM };
      const drawnNow = new Set(visible.map(element => element.id));
      let repeated = 0;
      for (const id of drawnNow) if (previouslyDrawn.has(id)) repeated += 1;
      previouslyDrawn = drawnNow;

      const outcome: StepOutcome = {
        frames: 0,
        candidates: visible.length,
        reusedFirstFrame: 0,
        generatedTotal: 0,
        entries: 0,
        mb: 0,
      };
      let churnThisStep = 0;
      for (let frame = 0; frame < 60; frame += 1) {
        let stats: StaticSceneFrameStats | null = null;
        renderStaticScene(host.canvas, elements, viewport, {
          gridEnabled: false,
          gridSize: 20,
          zoom: ZOOM,
          theme: 'light',
          dpr: 1,
          elements,
          visibleElements: visible,
          onFrameStats: reported => {
            stats = reported;
          },
        });
        const reported = stats as unknown as StaticSceneFrameStats;
        outcome.frames += 1;
        outcome.generatedTotal += reported.bitmapsGenerated;
        if (outcome.frames === 1) outcome.reusedFirstFrame = reported.bitmapsReused;
        churnThisStep += Math.max(0, reported.bitmapsGenerated - (visible.length - repeated));
        if (reported.bitmapsDeferred === 0) break;
      }
      const cache = getElementBitmapCacheStatsForTest();
      outcome.entries = cache.entries;
      outcome.mb = cache.trackedBytes / (1024 * 1024);
      unexplainedRegenerations += churnThisStep;

      process.stdout.write(
        `${step.label.padEnd(8)} panY=${String(Math.round(step.panY)).padStart(5)} ` +
          `candidates=${String(outcome.candidates).padStart(4)} ` +
          `overlapFromPrevStep=${String(repeated).padStart(4)} ` +
          `reusedFirstFrame=${String(outcome.reusedFirstFrame).padStart(4)} ` +
          `framesToConverge=${String(outcome.frames).padStart(2)} ` +
          `generatedTotal=${String(outcome.generatedTotal).padStart(4)} ` +
          `entries=${String(outcome.entries).padStart(5)} ` +
          `mb=${outcome.mb.toFixed(1)}\n`
      );
    }
    process.stdout.write(`cumulative unexplained regenerations: ${unexplainedRegenerations}\n`);
  } finally {
    host.dispose();
    resetElementBitmapCacheForTest();
  }
}

async function main(): Promise<void> {
  const scene = makeScene(10_000, 'mixed');
  const worldHeight = 10_000;
  const viewHeightDevice = VIEW.height;
  const stepPx = viewHeightDevice / 2;
  const lastPanY = -((worldHeight - viewHeightDevice / ZOOM) * ZOOM);
  const down: Step[] = [];
  for (let y = 0; y >= lastPanY; y -= stepPx) {
    down.push({ label: `down ${(down.length + 1).toString().padStart(2)}`, panY: y });
  }
  const up = [...down]
    .reverse()
    .map((step, index) => ({ label: `up ${(index + 1).toString().padStart(2)}`, panY: step.panY }));

  process.stdout.write(
    `scene: ${scene.length} elements, ${(worldHeight * 140).toLocaleString()} x ${worldHeight} world px, ` +
      `viewport ${VIEW.width}x${VIEW.height} at zoom ${ZOOM}\n`
  );
  process.stdout.write('--- walk down (each step half a screen) ---\n');
  run(down, scene);
  process.stdout.write('--- walk back up to the start ---\n');
  run(up, scene);

  const host = createCountingHost({ width: VIEW.width, height: VIEW.height });
  const visible = cull(scene, 0);
  const viewport = { x: 0, y: 0, ...VIEW, zoom: ZOOM };
  const gc = await measureGc(() => {
    renderStaticScene(host.canvas, scene, viewport, {
      gridEnabled: false,
      gridSize: 20,
      zoom: ZOOM,
      theme: 'light',
      dpr: 1,
      elements: scene,
      visibleElements: visible,
      maxNewBitmapsPerFrame: 0,
    });
  });
  host.dispose();
  process.stdout.write(
    `one steady frame of ${visible.length} blits: gcEvents=${gc.gcEvents} gcPauseMs=${gc.gcPauseMs}\n`
  );
  resetElementBitmapCacheForTest();
}

void main();
