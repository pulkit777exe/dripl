'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { screenToCanvas, type Viewport } from '@/utils/canvas-coordinates';

export interface CanvasPoint {
  x: number;
  y: number;
}

interface UseCanvasCoordinatesOptions {
  containerRef: RefObject<HTMLDivElement | null>;
  viewport: Viewport;
  gridEnabled: boolean;
  gridSize: number;
}

export function useCanvasCoordinates({
  containerRef,
  viewport,
  gridEnabled,
  gridSize,
}: UseCanvasCoordinatesOptions) {
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const originCacheRef = useRef<{ canvas: HTMLCanvasElement; left: number; top: number } | null>(
    null
  );
  const clearFrameRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (clearFrameRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(clearFrameRef.current);
      }
    },
    []
  );

  const readCanvasOrigin = useCallback((canvas: HTMLCanvasElement) => {
    const cached = originCacheRef.current;
    if (cached && cached.canvas === canvas) return cached;
    const rect = canvas.getBoundingClientRect();
    const entry = { canvas, left: rect.left, top: rect.top };
    originCacheRef.current = entry;
    if (typeof requestAnimationFrame !== 'undefined') {
      if (clearFrameRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(clearFrameRef.current);
      }
      clearFrameRef.current = requestAnimationFrame(() => {
        originCacheRef.current = null;
        clearFrameRef.current = null;
      });
    }
    return entry;
  }, []);

  const getCanvasCoordinates = useCallback(
    (e: React.MouseEvent | React.DragEvent | React.PointerEvent): CanvasPoint => {
      const target = e.target as Node;
      const canvas =
        target && target instanceof HTMLCanvasElement
          ? target
          : containerRef.current?.querySelector('canvas');
      if (!canvas) return { x: 0, y: 0 };
      const rect = readCanvasOrigin(canvas);
      const pixelX = e.clientX - rect.left;
      const pixelY = e.clientY - rect.top;
      return screenToCanvas(pixelX, pixelY, viewportRef.current);
    },
    [containerRef, readCanvasOrigin]
  );

  const snapPointToGrid = useCallback(
    (point: CanvasPoint): CanvasPoint => {
      if (!gridEnabled || gridSize <= 1) return point;
      return {
        x: Math.round(point.x / gridSize) * gridSize,
        y: Math.round(point.y / gridSize) * gridSize,
      };
    },
    [gridEnabled, gridSize]
  );

  return { getCanvasCoordinates, snapPointToGrid };
}
