import type { DriplElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';
import { clipToFrame, snapPanToDevicePixels } from '@dripl/element/staticScene';
import { findContainingFrame } from '@/lib/canvas/frame-membership';
import { clearTextMeasurementCache, renderElement } from './elements';
import {
  drawBindingIndicator,
  drawCollaborators,
  drawEraserPath,
  drawGridDots,
  drawLockOverlays,
  drawMarquee,
  drawSelectionBox,
} from './overlays';
import type { RenderSceneOptions } from './sceneTypes';

export type {
  CollaboratorCursor,
  MarqueeSelection,
  RenderSceneOptions,
  SceneViewport,
} from './sceneTypes';
export { clearTextMeasurementCache };

const DEFAULT_GRID_SIZE = 20;
const HIT_CULL_PADDING = 20;

function collectOverlayLookupIds(options: {
  selectedIds: ReadonlySet<string>;
  lockOwners: ReadonlyMap<string, string>;
  hoveredBindingId: string | null;
  startPointBindingId: string | null;
}): ReadonlySet<string> {
  const wanted = new Set<string>();
  for (const id of options.selectedIds) wanted.add(id);
  for (const id of options.lockOwners.keys()) wanted.add(id);
  if (options.hoveredBindingId) wanted.add(options.hoveredBindingId);
  if (options.startPointBindingId) wanted.add(options.startPointBindingId);
  return wanted;
}

function indexWantedElements(
  elements: readonly DriplElement[],
  wanted: ReadonlySet<string>
): ReadonlyMap<string, DriplElement> {
  const index = new Map<string, DriplElement>();
  if (wanted.size === 0) return index;
  for (const element of elements) {
    if (wanted.has(element.id)) index.set(element.id, element);
  }
  return index;
}

function isElementVisible(
  element: DriplElement,
  viewport: RenderSceneOptions['viewport'],
  canvasWidth: number,
  canvasHeight: number
): boolean {
  const worldLeft = -viewport.x / viewport.zoom - HIT_CULL_PADDING;
  const worldTop = -viewport.y / viewport.zoom - HIT_CULL_PADDING;
  const worldRight = worldLeft + canvasWidth / viewport.zoom + HIT_CULL_PADDING * 2;
  const worldBottom = worldTop + canvasHeight / viewport.zoom + HIT_CULL_PADDING * 2;

  const bounds = getElementBounds(element);
  const elementRight = bounds.x + bounds.width;
  const elementBottom = bounds.y + bounds.height;

  return !(
    elementRight < worldLeft ||
    bounds.x > worldRight ||
    elementBottom < worldTop ||
    bounds.y > worldBottom
  );
}

export function renderInteractiveScene({
  ctx,
  viewport,
  canvasWidth,
  canvasHeight,
  elements,
  draftElement,
  selectedIds = new Set<string>(),
  eraserPath = [],
  marqueeSelection,
  collaborators = [],
  gridEnabled = false,
  gridSize = DEFAULT_GRID_SIZE,
  theme = 'dark',
  lockOwners = new Map<string, string>(),
  localUserId = null,
  renderCommittedElements = true,
  dpr = 1,
  clearCanvas = true,
  hoveredBindingId,
  startPointBindingId,
}: RenderSceneOptions): void {
  if (clearCanvas) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvasWidth * dpr, canvasHeight * dpr);
    ctx.restore();
  }

  let elementsById: ReadonlyMap<string, DriplElement> | undefined;
  const getElementsById = (): ReadonlyMap<string, DriplElement> => {
    if (!elementsById) {
      elementsById = indexWantedElements(
        elements,
        collectOverlayLookupIds({
          selectedIds,
          lockOwners,
          hoveredBindingId: hoveredBindingId ?? null,
          startPointBindingId: startPointBindingId ?? null,
        })
      );
    }
    return elementsById;
  };

  ctx.save();
  ctx.setTransform(
    viewport.zoom * dpr,
    0,
    0,
    viewport.zoom * dpr,
    snapPanToDevicePixels(viewport.x, dpr) * dpr,
    snapPanToDevicePixels(viewport.y, dpr) * dpr
  );

  if (gridEnabled) {
    drawGridDots(ctx, viewport, canvasWidth, canvasHeight, theme, gridSize);
  }

  if (renderCommittedElements) {
    for (const element of elements) {
      if (!isElementVisible(element, viewport, canvasWidth, canvasHeight)) {
        continue;
      }
      renderElement(ctx, element, viewport.zoom, theme);
    }
  }

  if (draftElement && !draftElement.isDeleted) {
    const clipFrame = findContainingFrame(elements, draftElement);
    if (clipFrame) {
      ctx.save();
      clipToFrame(ctx, clipFrame);
    }
    renderElement(ctx, draftElement, viewport.zoom, theme);
    if (clipFrame) ctx.restore();
  }

  if (hoveredBindingId) {
    drawBindingIndicator(ctx, getElementsById(), hoveredBindingId, viewport, 'end');
  }
  if (startPointBindingId) {
    drawBindingIndicator(ctx, getElementsById(), startPointBindingId, viewport, 'start');
  }

  drawEraserPath(ctx, eraserPath, viewport.zoom);

  if (lockOwners.size > 0) {
    drawLockOverlays(ctx, getElementsById(), lockOwners, localUserId);
  }

  ctx.restore();
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (marqueeSelection?.active) {
    drawMarquee(ctx, marqueeSelection, viewport);
  }

  if (selectedIds.size > 0) {
    drawSelectionBox(ctx, selectedIds, viewport, getElementsById());
  }

  if (collaborators.length > 0) {
    drawCollaborators(ctx, collaborators, viewport);
  }
  ctx.restore();
}
