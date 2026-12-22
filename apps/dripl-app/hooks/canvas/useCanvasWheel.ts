'use client';

import { useEffect, useRef } from 'react';
import { useCanvasStore } from '@/lib/store';
import {
  normalizeWheelDelta,
  wheelZoomFactor,
  zoomToCursor,
  DEFAULT_ZOOM_SETTINGS,
} from '@/utils/zoomUtils';
import { throttleToFrame } from '@/utils/throttleToFrame';

interface UseCanvasWheelOptions {
  containerRef: React.RefObject<HTMLDivElement | null>;
  containerReady: boolean;
}

const PAN_SPEED = 1.5;

const WHEEL_DEAD_ZONE_PX = 0.5;

type PendingWheel =
  | { kind: 'zoom'; factor: number; clientX: number; clientY: number }
  | { kind: 'pan'; dx: number; dy: number };

export function useCanvasWheel({ containerRef, containerReady }: UseCanvasWheelOptions) {
  const gestureActiveRef = useRef(false);
  const gestureEndTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<PendingWheel | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const endGesture = () => {
      gestureActiveRef.current = false;
      gestureEndTimerRef.current = null;
      useCanvasStore.getState().setShouldCacheIgnoreZoom(false);
    };

    const applyPending = () => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (!pending) return;

      const state = useCanvasStore.getState();

      if (pending.kind === 'pan') {
        state.setPan(state.panX - pending.dx * PAN_SPEED, state.panY - pending.dy * PAN_SPEED);
        return;
      }

      const rect = container.getBoundingClientRect();
      const next = zoomToCursor(
        { zoom: state.zoom, panX: state.panX, panY: state.panY },
        pending.clientX - rect.left,
        pending.clientY - rect.top,
        pending.factor,
        DEFAULT_ZOOM_SETTINGS.minZoom,
        DEFAULT_ZOOM_SETTINGS.maxZoom
      );
      state.setViewport(next.zoom, next.panX, next.panY);
    };

    const throttledApply = throttleToFrame(applyPending);

    const accumulate = (next: PendingWheel) => {
      const pending = pendingRef.current;
      if (!pending || pending.kind !== next.kind) {
        if (pending) applyPending();
        pendingRef.current = next;
        throttledApply();
        return;
      }

      if (pending.kind === 'pan' && next.kind === 'pan') {
        pending.dx += next.dx;
        pending.dy += next.dy;
      } else if (pending.kind === 'zoom' && next.kind === 'zoom') {
        pending.factor *= next.factor;
        pending.clientX = next.clientX;
        pending.clientY = next.clientY;
      }
    };

    const handleWheel = (e: WheelEvent) => {
      if (!(e.target instanceof HTMLCanvasElement) && e.target !== container) return;
      const isShift = e.shiftKey;
      const { dx, dy } = normalizeWheelDelta(e);

      const wheelZoom = useCanvasStore.getState().wheelZoom;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < WHEEL_DEAD_ZONE_PX) return;
      if (isShift || (!e.ctrlKey && !e.metaKey && (!wheelZoom || Math.abs(dx) > 0))) {
        e.preventDefault();
        accumulate({ kind: 'pan', dx: isShift ? dx || dy : dx, dy: isShift ? 0 : dy });
        return;
      }

      if (Math.abs(dy) < WHEEL_DEAD_ZONE_PX) return;
      e.preventDefault();

      const state = useCanvasStore.getState();
      accumulate({
        kind: 'zoom',
        factor: wheelZoomFactor(dy),
        clientX: e.clientX,
        clientY: e.clientY,
      });

      if (!gestureActiveRef.current) {
        gestureActiveRef.current = true;
        state.setShouldCacheIgnoreZoom(true);
      }
      if (gestureEndTimerRef.current !== null) {
        window.clearTimeout(gestureEndTimerRef.current);
      }
      gestureEndTimerRef.current = window.setTimeout(endGesture, 150);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
      throttledApply.cancel();
      pendingRef.current = null;
      if (gestureEndTimerRef.current !== null) {
        window.clearTimeout(gestureEndTimerRef.current);
        gestureEndTimerRef.current = null;
      }
      gestureActiveRef.current = false;
      useCanvasStore.getState().setShouldCacheIgnoreZoom(false);
    };
  }, [containerRef, containerReady]);
}
