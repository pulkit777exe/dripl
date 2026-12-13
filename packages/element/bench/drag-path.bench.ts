import { performance } from 'node:perf_hooks';
import type { DriplElement } from '@dripl/common';
import { mutateElement } from '../src/mutateElement';
import {
  DEFAULT_MAX_NEW_BITMAPS_PER_FRAME,
  renderStaticScene,
  resetElementBitmapCacheForTest,
  type StaticSceneConfig,
  type StaticSceneFrameStats,
} from '../src/staticScene';
import { makeScene } from './scene';
import { createCountingHost } from './counting-canvas';

const VIEWPORT = { width: 1280, height: 720 } as const;
const CELLS = 100;

interface SceneViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

const DRAGGED_PER_FRAME = [1, 10, 100];

function sceneViewport(): SceneViewport {
  return { x: 0, y: 0, width: VIEWPORT.width, height: VIEWPORT.height, zoom: 1 };
}

function baseConfig(): StaticSceneConfig {
  return { gridEnabled: false, gridSize: 20, zoom: 1, theme: 'light', dpr: 1 };
}

interface FrameResult {
  bitmapsGenerated: number;
  bitmapsReused: number;
  bitmapsDeferred: number;
  ms: number;
}

function renderFrame(canvas: HTMLCanvasElement, elements: DriplElement[]): FrameResult {
  let stats: StaticSceneFrameStats | null = null;
  const startedAt = performance.now();
  renderStaticScene(canvas, elements, sceneViewport(), {
    ...baseConfig(),
    elements,
    visibleElements: elements,
    onFrameStats: frame => {
      stats = frame;
    },
  });
  const ms = performance.now() - startedAt;
  const frame = stats as StaticSceneFrameStats | null;
  return {
    bitmapsGenerated: frame?.bitmapsGenerated ?? -1,
    bitmapsReused: frame?.bitmapsReused ?? -1,
    bitmapsDeferred: frame?.bitmapsDeferred ?? -1,
    ms,
  };
}

function warmCache(canvas: HTMLCanvasElement, elements: DriplElement[]): number {
  const cap = Math.ceil(elements.length / DEFAULT_MAX_NEW_BITMAPS_PER_FRAME) + 25;
  for (let pass = 1; pass <= cap; pass += 1) {
    const frame = renderFrame(canvas, elements);
    if (frame.bitmapsGenerated === 0 && frame.bitmapsDeferred === 0) return pass;
  }
  throw new Error(`cache did not settle within ${cap} frames`);
}

function translate(elements: DriplElement[], count: number, step: number): DriplElement[] {
  const next = elements.slice();
  for (let index = 0; index < count; index += 1) {
    const element = next[index];
    if (!element) continue;
    next[index] = mutateElement(element, {
      x: (element.x ?? 0) + step,
      y: (element.y ?? 0) + step,
    });
  }
  return next;
}

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function run(totalElements: number): void {
  const host = createCountingHost(VIEWPORT);
  const canvas = host.canvas;
  say(
    `\nscene: ${totalElements} elements (${CELLS}-wide grid, viewport ${VIEWPORT.width}x${VIEWPORT.height})`
  );
  say('dragged/frame | gen/frame | reuse/frame | defer/frame | ms/frame | verdict');

  for (const dragged of DRAGGED_PER_FRAME) {
    resetElementBitmapCacheForTest();
    let elements = makeScene(totalElements, 'mixed');
    const warmPasses = warmCache(canvas, elements);
    if (warmPasses > 1 && dragged === DRAGGED_PER_FRAME[0]) {
      say(`  (cache warmed to completion in ${warmPasses} frames before measuring)`);
    }

    let generated = 0;
    let reused = 0;
    let deferred = 0;
    let ms = 0;
    const frames = 20;

    for (let frame = 0; frame < frames; frame += 1) {
      elements = translate(elements, dragged, 0.25);
      const result = renderFrame(canvas, elements);
      generated += result.bitmapsGenerated;
      reused += result.bitmapsReused;
      deferred += result.bitmapsDeferred;
      ms += result.ms;
    }

    const genPerFrame = generated / frames;
    const reusePerFrame = reused / frames;
    const deferredPerFrame = deferred / frames;
    const msPerFrame = ms / frames;
    const verdict =
      genPerFrame === 0 && deferredPerFrame === 0
        ? 'ok — bitmap reused'
        : `WASTEFUL — ${genPerFrame} rebuilt/frame`;
    say(
      `${String(dragged).padStart(13)} | ${genPerFrame.toFixed(1).padStart(9)} | ${reusePerFrame
        .toFixed(1)
        .padStart(11)} | ${deferredPerFrame.toFixed(1).padStart(11)} | ${msPerFrame
        .toFixed(2)
        .padStart(7)} | ${verdict}`
    );
  }
}

say('drag-path: cost of a frame while elements are being translated');
say('counts are the claim; the ms column only shows its own noise floor');
run(200);
run(1000);
