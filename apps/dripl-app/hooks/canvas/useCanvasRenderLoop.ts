'use client';

import { useCallback, useEffect, useRef } from 'react';
import { perfMark, perfMeasure } from '@/utils/performance';

export function useCanvasRenderLoop(render: () => void, label = 'canvas'): () => void {
  const renderRef = useRef(render);
  const frameRef = useRef<number | null>(null);
  const dirtyRef = useRef(true);
  const scheduleRef = useRef<() => void>(() => undefined);

  renderRef.current = render;

  const schedule = useCallback(() => {
    dirtyRef.current = true;

    if (frameRef.current !== null) {
      return;
    }

    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;

      if (!dirtyRef.current) {
        return;
      }

      dirtyRef.current = false;
      const startMark = `${label}:frame:start`;
      const endMark = `${label}:frame:end`;
      perfMark(startMark);
      try {
        renderRef.current();
      } finally {
        perfMark(endMark);
        perfMeasure(`${label}:frame`, startMark, endMark);
      }

      if (dirtyRef.current) {
        scheduleRef.current();
      }
    });
  }, [label]);

  scheduleRef.current = schedule;

  useEffect(() => {
    schedule();

    return () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [schedule]);

  return schedule;
}
