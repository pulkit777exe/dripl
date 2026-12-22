import type { DriplElement } from '@dripl/common';
import { getParentFrameId } from '@dripl/common/frame-membership';
import { createRoughCanvas, renderRoughElement } from './rough-renderer';
import { imageCache } from './image-cache';
import { getElementBounds } from '@dripl/math/intersection';
import { applyDarkModeFilter } from './theme';

export interface StaticSceneViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

export interface StaticSceneConfig {
  gridEnabled: boolean;
  gridSize: number;
  zoom: number;
  theme: 'light' | 'dark';
  dpr: number;
  shouldCacheIgnoreZoom?: boolean;
  elements?: DriplElement[];
  visibleElements?: readonly DriplElement[];
  onAssetLoad?: () => void;
  maxNewBitmapsPerFrame?: number;
  onFrameStats?: (stats: StaticSceneFrameStats) => void;
}

export interface StaticSceneFrameStats {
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
}

type CanvasLike = HTMLCanvasElement | OffscreenCanvas;

interface CacheEntry {
  canvas: CanvasLike;
  version: number;
  theme: 'light' | 'dark';
  pixelsPerUnit: number;
  dependencyVersions: ReadonlyMap<string, number> | null;
}

const elementCanvasCache = new WeakMap<DriplElement, CacheEntry>();

const ELEMENT_BITMAP_CACHE_BYTE_BUDGET = 128 * 1024 * 1024;
const ELEMENT_BITMAP_CACHE_ENTRY_LIMIT = 20_000;

const bitmapOrder: Set<DriplElement> = new Set();
let cachedBitmapBytes = 0;

function bitmapBytes(canvas: CanvasLike): number {
  return Math.max(0, canvas.width * canvas.height * 4);
}

function evictBitmapsToFit(): void {
  while (
    (cachedBitmapBytes > ELEMENT_BITMAP_CACHE_BYTE_BUDGET ||
      bitmapOrder.size > ELEMENT_BITMAP_CACHE_ENTRY_LIMIT) &&
    bitmapOrder.size > 0
  ) {
    const oldest = bitmapOrder.values().next();
    if (oldest.done) break;
    const element = oldest.value;
    bitmapOrder.delete(element);
    const entry = elementCanvasCache.get(element);
    if (entry) {
      cachedBitmapBytes -= bitmapBytes(entry.canvas);
      elementCanvasCache.delete(element);
    }
    if (cachedBitmapBytes < 0) cachedBitmapBytes = 0;
  }
}

const elementIdMap = new Map<string, DriplElement>();

const elementIdLookupCache = new WeakMap<readonly DriplElement[], Map<string, DriplElement>>();

function sceneById(
  elements: readonly DriplElement[] | undefined,
  id: string
): DriplElement | undefined {
  if (!elements) return undefined;
  let lookup = elementIdLookupCache.get(elements);
  if (!lookup) {
    lookup = new Map(elements.map(element => [element.id, element]));
    elementIdLookupCache.set(elements, lookup);
  }
  return lookup.get(id);
}

function collectDependencyIds(element: DriplElement): string[] {
  const ids: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value !== 'string' || !value) return;
    if (!ids.includes(value)) ids.push(value);
  };
  add(element.labelId);
  add(element.boundElementId);
  if (element.boundElements) {
    for (const bound of element.boundElements) {
      if (bound) add(bound.id);
    }
  }
  return ids;
}

function dependencyVersions(
  element: DriplElement,
  elements: readonly DriplElement[] | undefined
): Map<string, number> | null {
  const ids = collectDependencyIds(element);
  if (ids.length === 0) return null;
  const versions = new Map<string, number>();
  for (const id of ids) {
    versions.set(id, sceneById(elements, id)?.version ?? -1);
  }
  return versions;
}

function dependenciesUnchanged(
  recorded: ReadonlyMap<string, number> | null,
  element: DriplElement,
  elements: readonly DriplElement[] | undefined
): boolean {
  if (!recorded || recorded.size === 0) return true;
  if (recorded.size !== collectDependencyIds(element).length) return false;
  for (const [id, version] of recorded) {
    if ((sceneById(elements, id)?.version ?? -1) !== version) return false;
  }
  return true;
}

const ELEMENT_CANVAS_AREA_LIMIT = 16_777_216;
const ELEMENT_CANVAS_AXIS_LIMIT = 32_767;

export const DEFAULT_MAX_NEW_BITMAPS_PER_FRAME = 100;

export interface ElementCanvasSize {
  width: number;
  height: number;
  scale: number;
}

export function computeElementCanvasSize(
  elementWidth: number,
  elementHeight: number,
  dpr: number,
  padding: number
): ElementCanvasSize {
  const ratio = dpr > 0 ? dpr : 1;
  let width = (Math.max(elementWidth, 1) + padding * 2) * ratio;
  let height = (Math.max(elementHeight, 1) + padding * 2) * ratio;
  let scale = 1;

  if (width > ELEMENT_CANVAS_AXIS_LIMIT || height > ELEMENT_CANVAS_AXIS_LIMIT) {
    scale = Math.min(ELEMENT_CANVAS_AXIS_LIMIT / width, ELEMENT_CANVAS_AXIS_LIMIT / height);
    width *= scale;
    height *= scale;
  }

  if (width * height > ELEMENT_CANVAS_AREA_LIMIT) {
    scale = Math.sqrt(ELEMENT_CANVAS_AREA_LIMIT / (width * height));
    width *= scale;
    height *= scale;
  }

  return {
    width: Math.max(1, Math.floor(width)),
    height: Math.max(1, Math.floor(height)),
    scale,
  };
}

function getElementVersion(el: DriplElement): number {
  return el.version ?? 0;
}

export const collectDependencyIdsForTest = collectDependencyIds;
export const dependenciesUnchangedForTest = dependenciesUnchanged;

export function hasCachedBitmapForTest(element: DriplElement): boolean {
  return elementCanvasCache.has(element);
}

export function seedCacheEntryForTest(
  element: DriplElement,
  width = 120,
  height = 90,
  dependencyVersions: ReadonlyMap<string, number> | null = null
): void {
  const replaced = elementCanvasCache.get(element);
  if (replaced) cachedBitmapBytes -= bitmapBytes(replaced.canvas);
  if (cachedBitmapBytes < 0) cachedBitmapBytes = 0;
  elementCanvasCache.set(element, {
    canvas: { width, height } as unknown as CacheEntry['canvas'],
    version: element.version ?? 0,
    theme: 'light',
    pixelsPerUnit: 1,
    dependencyVersions,
  });
  elementIdMap.set(element.id, element);
  bitmapOrder.add(element);
  cachedBitmapBytes += width * height * 4;
  evictBitmapsToFit();
}

export function getElementBitmapCacheStatsForTest(): {
  entries: number;
  trackedBytes: number;
} {
  return { entries: bitmapOrder.size, trackedBytes: cachedBitmapBytes };
}

export function evictBitmapsToFitForTest(): void {
  evictBitmapsToFit();
}

export function resetElementBitmapCacheForTest(): void {
  for (const element of [...bitmapOrder]) dropCachedBitmap(element);
  elementIdMap.clear();
  bitmapOrder.clear();
  cachedBitmapBytes = 0;
}

export const ELEMENT_BITMAP_CACHE_LIMITS = {
  byteBudget: ELEMENT_BITMAP_CACHE_BYTE_BUDGET,
  entryLimit: ELEMENT_BITMAP_CACHE_ENTRY_LIMIT,
} as const;

let invalidateCallCount = 0;

export function getInvalidateCallCount(): number {
  return invalidateCallCount;
}

export function resetInvalidateCallCount(): void {
  invalidateCallCount = 0;
}

export function clipToFrame(ctx: CanvasRenderingContext2D, frame: DriplElement): void {
  const angle = frame.angle ?? 0;
  const cx = frame.x + frame.width / 2;
  const cy = frame.y + frame.height / 2;
  ctx.beginPath();
  if (angle) {
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.rect(-frame.width / 2, -frame.height / 2, frame.width, frame.height);
    ctx.rotate(-angle);
    ctx.translate(-cx, -cy);
  } else {
    ctx.rect(frame.x, frame.y, frame.width, frame.height);
  }
  ctx.clip();
}

function mapLiveFrames(elements: readonly DriplElement[]): Map<string, DriplElement> {
  const frames = new Map<string, DriplElement>();
  for (const element of elements) {
    if (element.type === 'frame' && !element.isDeleted) frames.set(element.id, element);
  }
  return frames;
}

export function renderStaticScene(
  canvas: HTMLCanvasElement,
  elements: DriplElement[],
  viewport: StaticSceneViewport,
  config: StaticSceneConfig
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const frameStartedAt =
    typeof config.onFrameStats === 'function' && typeof performance !== 'undefined'
      ? performance.now()
      : 0;

  bootstrapCanvas(ctx, canvas, viewport, config);

  if (config.gridEnabled) {
    drawGrid(ctx, viewport, config);
  }

  const shouldCacheIgnoreZoom = config.shouldCacheIgnoreZoom ?? false;

  const configWithElements = { ...config, elements };

  const hasSpatialCandidates = config.visibleElements !== undefined;
  const drawableElements = config.visibleElements ?? elements;

  const stats: StaticSceneFrameStats = {
    candidates: 0,
    elementsDrawn: 0,
    bitmapsGenerated: 0,
    bitmapsReused: 0,
    elementsSkipped: 0,
    bitmapsDeferred: 0,
  };

  const timed = typeof config.onFrameStats === 'function';
  const clock = (): number => (timed && typeof performance !== 'undefined' ? performance.now() : 0);
  if (timed) stats.setupMs = clock() - frameStartedAt;

  let newBitmapsRemaining = config.maxNewBitmapsPerFrame ?? DEFAULT_MAX_NEW_BITMAPS_PER_FRAME;

  const entryAlpha = ctx.globalAlpha;

  let visibleFramesById: Map<string, DriplElement> | undefined;
  let allFramesById: Map<string, DriplElement> | undefined;

  for (const element of drawableElements) {
    if (element.isDeleted) continue;

    if (!hasSpatialCandidates && !isElementVisible(element, viewport, config.zoom)) continue;

    let clipped = false;
    const frameId = getParentFrameId(element);
    if (frameId) {
      visibleFramesById ??= mapLiveFrames(drawableElements);
      let frame = visibleFramesById.get(frameId);
      if (!frame && hasSpatialCandidates) {
        allFramesById ??= mapLiveFrames(elements);
        frame = allFramesById.get(frameId);
      }
      if (frame) {
        ctx.save();
        clipToFrame(ctx, frame);
        clipped = true;
      }
    }

    stats.candidates += 1;
    const startedAt = clock();
    const result = drawElement(
      ctx,
      element,
      viewport,
      configWithElements,
      shouldCacheIgnoreZoom,
      newBitmapsRemaining
    );
    if (result.status === 'deferred') {
      drawElementPlaceholder(ctx, element, config);
      stats.bitmapsDeferred += 1;
      stats.elementsDrawn += 1;
      if (timed) stats.directMs = (stats.directMs ?? 0) + (clock() - startedAt);
      if (clipped) ctx.restore();
      continue;
    }
    if (result.status === 'failed') {
      stats.elementsSkipped += 1;
      if (clipped) ctx.restore();
      continue;
    }
    stats.elementsDrawn += 1;
    if (result.generated) {
      stats.bitmapsGenerated += 1;
      newBitmapsRemaining -= 1;
      if (timed) stats.generateMs = (stats.generateMs ?? 0) + (clock() - startedAt);
    } else {
      stats.bitmapsReused += 1;
      if (timed) stats.blitMs = (stats.blitMs ?? 0) + (clock() - startedAt);
    }
    if (clipped) ctx.restore();
  }

  if (ctx.globalAlpha !== entryAlpha) ctx.globalAlpha = entryAlpha;

  config.onFrameStats?.(stats);
}

export function invalidateElementCache(elementId: string): void {
  invalidateCallCount += 1;
  const element = elementIdMap.get(elementId);
  if (element !== undefined) {
    dropCachedBitmap(element);
    elementIdMap.delete(elementId);
  }
}

function dropCachedBitmap(element: DriplElement): void {
  const entry = elementCanvasCache.get(element);
  if (entry) cachedBitmapBytes -= bitmapBytes(entry.canvas);
  if (cachedBitmapBytes < 0) cachedBitmapBytes = 0;
  elementCanvasCache.delete(element);
  bitmapOrder.delete(element);
}

export const dropCachedBitmapForTest = dropCachedBitmap;

export function carryForwardElementCache(previous: DriplElement, next: DriplElement): void {
  const entry = elementCanvasCache.get(previous);

  if (entry === undefined) {
    if (elementIdMap.get(previous.id) === previous) elementIdMap.set(next.id, next);
    return;
  }

  const embedded = entry.dependencyVersions;
  if (embedded !== null && embedded.size > 0) {
    dropCachedBitmap(previous);
    elementIdMap.delete(previous.id);
    return;
  }

  const carried: CacheEntry = { ...entry, version: getElementVersion(next) };
  elementCanvasCache.delete(previous);
  elementCanvasCache.set(next, carried);
  bitmapOrder.delete(previous);
  bitmapOrder.add(next);
  elementIdMap.set(next.id, next);
}

export function clearStaticSceneCache(): void {
  elementIdMap.clear();
  bitmapOrder.clear();
  cachedBitmapBytes = 0;
}

export function snapPanToDevicePixels(pan: number, dpr: number): number {
  if (!(dpr > 0)) return pan;
  return Math.round(pan * dpr) / dpr;
}

function bootstrapCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  viewport: StaticSceneViewport,
  config: StaticSceneConfig
): void {
  const { dpr } = config;
  const bufferW = Math.round(viewport.width * dpr);
  const bufferH = Math.round(viewport.height * dpr);

  if (canvas.width !== bufferW || canvas.height !== bufferH) {
    canvas.width = bufferW;
    canvas.height = bufferH;
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, bufferW, bufferH);

  ctx.imageSmoothingQuality = 'high';

  ctx.scale(dpr, dpr);
  ctx.scale(config.zoom, config.zoom);
  ctx.translate(
    snapPanToDevicePixels(viewport.x, dpr) / config.zoom,
    snapPanToDevicePixels(viewport.y, dpr) / config.zoom
  );
}

const MIN_GRID_CELL_PX = 10;

function drawGrid(
  ctx: CanvasRenderingContext2D,
  viewport: StaticSceneViewport,
  config: StaticSceneConfig
): void {
  const { gridSize } = config;
  const zoom = config.zoom;

  const cellPx = gridSize * zoom;
  const step = cellPx > 0 ? gridSize * Math.max(1, Math.ceil(MIN_GRID_CELL_PX / cellPx)) : 0;
  if (!(step > 0)) return;

  const worldLeft = -viewport.x / zoom;
  const worldTop = -viewport.y / zoom;
  const worldRight = worldLeft + viewport.width / zoom;
  const worldBottom = worldTop + viewport.height / zoom;

  ctx.save();
  ctx.strokeStyle = config.theme === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
  ctx.lineWidth = 1 / zoom;

  const startX = Math.floor(worldLeft / step) * step;
  const startY = Math.floor(worldTop / step) * step;

  ctx.beginPath();
  for (let wx = startX; wx <= worldRight; wx += step) {
    ctx.moveTo(wx, worldTop);
    ctx.lineTo(wx, worldBottom);
  }
  for (let wy = startY; wy <= worldBottom; wy += step) {
    ctx.moveTo(worldLeft, wy);
    ctx.lineTo(worldRight, wy);
  }
  ctx.stroke();
  ctx.restore();
}

function isElementVisible(el: DriplElement, viewport: StaticSceneViewport, zoom: number): boolean {
  const padding = 20;
  const worldLeft = -viewport.x / zoom - padding;
  const worldTop = -viewport.y / zoom - padding;
  const worldRight = worldLeft + viewport.width / zoom + padding * 2;
  const worldBottom = worldTop + viewport.height / zoom + padding * 2;

  const bounds = getElementBounds(el);
  const elLeft = bounds.x;
  const elTop = bounds.y;
  const elRight = bounds.x + bounds.width;
  const elBottom = bounds.y + bounds.height;

  return !(
    elRight < worldLeft ||
    elLeft > worldRight ||
    elBottom < worldTop ||
    elTop > worldBottom
  );
}

function drawElement(
  ctx: CanvasRenderingContext2D,
  element: DriplElement,
  _viewport: StaticSceneViewport,
  config: StaticSceneConfig,
  shouldCacheIgnoreZoom: boolean = false,
  newBitmapsRemaining = Number.POSITIVE_INFINITY
): { status: 'drawn'; generated: boolean } | { status: 'deferred' } | { status: 'failed' } {
  if (element.type === 'image') {
    drawImageElement(ctx, element, config);
    return { status: 'drawn', generated: false };
  }

  const result = getOrCreateElementCanvas(
    element,
    config,
    shouldCacheIgnoreZoom,
    newBitmapsRemaining
  );
  if (result.status !== 'ready') return result;
  const { entry, generated } = result;
  const offscreen = entry.canvas;

  const opacity = typeof element.opacity === 'number' ? element.opacity : 1;

  const rotated = element.angle;
  if (rotated) ctx.save();
  ctx.globalAlpha = opacity;

  if (rotated) {
    const cx = element.x + element.width / 2;
    const cy = element.y + element.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(rotated);
    ctx.translate(-cx, -cy);
  }

  const padding = elementBitmapPadding(element);

  const angle = element.angle ?? 0;
  const rightAngle = Math.abs(angle / (Math.PI / 2) - Math.round(angle / (Math.PI / 2))) < 1e-6;
  const downsampling = config.zoom * config.dpr < entry.pixelsPerUnit;
  // Nearest-neighbor downsampling can drop thin strokes between sampled pixels.
  const crispBlit = (angle === 0 || rightAngle) && !shouldCacheIgnoreZoom && !downsampling;
  const prevSmoothing = ctx.imageSmoothingEnabled;
  if (crispBlit) ctx.imageSmoothingEnabled = false;

  ctx.drawImage(
    offscreen,
    element.x - padding,
    element.y - padding,
    offscreen.width / entry.pixelsPerUnit,
    offscreen.height / entry.pixelsPerUnit
  );
  if (crispBlit) ctx.imageSmoothingEnabled = prevSmoothing;

  if (rotated) ctx.restore();
  return { status: 'drawn', generated };
}

function elementFill(element: DriplElement): string | undefined {
  const background = element.backgroundColor;
  if (typeof background === 'string') return background;
  const legacy = (element as { fillColor?: unknown }).fillColor;
  return typeof legacy === 'string' ? legacy : undefined;
}

function drawElementPlaceholder(
  ctx: CanvasRenderingContext2D,
  element: DriplElement,
  config: StaticSceneConfig
): void {
  const width = element.width;
  const height = element.height;
  if (!(width > 0) || !(height > 0)) return;

  const opacity = typeof element.opacity === 'number' ? element.opacity : 1;
  const rotated = element.angle;
  if (rotated) ctx.save();
  ctx.globalAlpha = opacity;

  if (rotated) {
    const cx = element.x + width / 2;
    const cy = element.y + height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(rotated);
    ctx.translate(-cx, -cy);
  }

  if (elementFill(element) && elementFill(element) !== 'transparent') {
    const fill = elementFill(element)!;
    ctx.fillStyle = applyDarkModeFilter(fill, config.theme) ?? fill;
    ctx.fillRect(element.x, element.y, width, height);
  }
  const stroke =
    applyDarkModeFilter(element.strokeColor || '#1e1e1e', config.theme) ??
    element.strokeColor ??
    '#1e1e1e';
  ctx.strokeStyle = stroke;
  ctx.lineWidth = element.strokeWidth || 1;
  ctx.strokeRect(element.x, element.y, width, height);
  if (rotated) ctx.restore();
}

const PADDING = 10;

const FRAME_TITLE_PADDING = 30;

function elementBitmapPadding(element: DriplElement): number {
  return element.type === 'frame' && (element as { title?: unknown }).title
    ? FRAME_TITLE_PADDING
    : PADDING;
}

function getOrCreateElementCanvas(
  element: DriplElement,
  config: StaticSceneConfig,
  shouldCacheIgnoreZoom: boolean = false,
  newBitmapsRemaining = Number.POSITIVE_INFINITY
):
  | { status: 'ready'; entry: CacheEntry; generated: boolean }
  | { status: 'deferred' }
  | { status: 'failed' } {
  const version = getElementVersion(element);
  const cached = elementCanvasCache.get(element);

  if (
    cached &&
    (cached.version === version || shouldCacheIgnoreZoom) &&
    cached.theme === config.theme &&
    dependenciesUnchanged(cached.dependencyVersions, element, config.elements)
  ) {
    return { status: 'ready', entry: cached, generated: false };
  }

  if (newBitmapsRemaining <= 0) return { status: 'deferred' };

  const dpr = config.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const generated = generateElementCanvas(element, config);
  if (!generated) return { status: 'failed' };

  const entry: CacheEntry = {
    canvas: generated.canvas,
    version,
    theme: config.theme,
    pixelsPerUnit: dpr * generated.scale,
    dependencyVersions: dependencyVersions(element, config.elements),
  };
  const replaced = cached;
  if (replaced) cachedBitmapBytes -= bitmapBytes(replaced.canvas);
  if (cachedBitmapBytes < 0) cachedBitmapBytes = 0;

  const superseded = elementIdMap.get(element.id);
  if (superseded !== undefined && superseded !== element) dropCachedBitmap(superseded);

  elementCanvasCache.set(element, entry);
  elementIdMap.set(element.id, element);
  bitmapOrder.add(element);
  cachedBitmapBytes += bitmapBytes(entry.canvas);
  evictBitmapsToFit();
  return { status: 'ready', entry, generated: true };
}

function generateElementCanvas(
  element: DriplElement,
  config: StaticSceneConfig
): { canvas: CanvasLike; scale: number } | null {
  const dpr = config.dpr ?? (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const padding = elementBitmapPadding(element);

  const {
    width: w,
    height: h,
    scale,
  } = computeElementCanvasSize(element.width, element.height, dpr, padding);

  const canvas: CanvasLike =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(w, h)
      : (() => {
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          return c;
        })();

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(dpr * scale, dpr * scale);
  ctx.translate(padding, padding);

  const rc = createRoughCanvas(canvas as HTMLCanvasElement);
  if (rc) {
    ctx.translate(-element.x, -element.y);
    renderRoughElement(
      rc,
      ctx as CanvasRenderingContext2D,
      element,
      config.elements ?? [],
      config.theme
    );
  }

  return { canvas, scale };
}

function drawImageElement(
  ctx: CanvasRenderingContext2D,
  element: DriplElement,
  config: StaticSceneConfig
): void {
  const src: string | undefined = element.type === 'image' ? element.src : undefined;
  if (!src) return;

  const opacity = typeof element.opacity === 'number' ? element.opacity : 1;

  ctx.save();
  ctx.globalAlpha = opacity;

  if (element.angle) {
    const cx = element.x + element.width / 2;
    const cy = element.y + element.height / 2;
    ctx.translate(cx, cy);
    ctx.rotate(element.angle);
    ctx.translate(-cx, -cy);
  }

  const cached = imageCache.get(src);
  if (cached?.loaded) {
    const crop = element.type === 'image' ? element.crop : undefined;
    if (crop) {
      const { naturalWidth, naturalHeight } = cached.image;
      ctx.drawImage(
        cached.image,
        crop.x * naturalWidth,
        crop.y * naturalHeight,
        crop.width * naturalWidth,
        crop.height * naturalHeight,
        element.x,
        element.y,
        element.width,
        element.height
      );
    } else ctx.drawImage(cached.image, element.x, element.y, element.width, element.height);
  } else if (cached?.error) {
    ctx.fillStyle = config.theme === 'dark' ? 'rgba(255,100,100,0.15)' : 'rgba(255,0,0,0.1)';
    ctx.fillRect(element.x, element.y, element.width, element.height);
  } else {
    if (!cached) {
      void imageCache
        .load(src)
        .then(() => config.onAssetLoad?.())
        .catch(() => config.onAssetLoad?.());
    }
    ctx.fillStyle = config.theme === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(element.x, element.y, element.width, element.height);
  }

  ctx.restore();
}
