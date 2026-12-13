import { DEFAULT_ZOOM_SETTINGS } from '@/utils/zoomUtils';

export interface PinchPoint {
  x: number;
  y: number;
}

export function pinchDistance(a: PinchPoint, b: PinchPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.max(1, Math.sqrt(dx * dx + dy * dy));
}

export function pinchMidpoint(a: PinchPoint, b: PinchPoint): PinchPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export interface PinchStart {
  mid: PinchPoint;
  zoom: number;
  pan: PinchPoint;
  distance: number;
}

export function pinchZoomTransform(
  start: PinchStart,
  currentMid: PinchPoint,
  currentDistance: number
): { zoom: number; panX: number; panY: number } {
  const worldX = (start.mid.x - start.pan.x) / start.zoom;
  const worldY = (start.mid.y - start.pan.y) / start.zoom;
  const zoom = Math.max(
    DEFAULT_ZOOM_SETTINGS.minZoom,
    Math.min(DEFAULT_ZOOM_SETTINGS.maxZoom, start.zoom * (currentDistance / start.distance))
  );
  return {
    zoom,
    panX: currentMid.x - worldX * zoom,
    panY: currentMid.y - worldY * zoom,
  };
}
