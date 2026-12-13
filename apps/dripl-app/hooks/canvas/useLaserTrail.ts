'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';

export interface LaserPoint {
  x: number;
  y: number;
  createdAt: number;
}

export interface LaserTrail {
  readonly points: MutableRefObject<ReadonlyArray<LaserPoint>>;
  isActive: boolean;
  append: (x: number, y: number) => void;
  end: () => void;
  prune: (maxAgeMs: number) => void;
  clear: () => void;
}

const MAX_POINTS_PER_TRAIL = 160;
const LASER_EVENT_START = 'dripl:laser-start';
const LASER_EVENT_MOVE = 'dripl:laser-move';
const LASER_EVENT_END = 'dripl:laser-end';

interface LaserStartDetail {
  x: number;
  y: number;
}

interface LaserMoveDetail {
  x: number;
  y: number;
}

export function useLaserTrail(): LaserTrail {
  const pointsRef = useRef<ReadonlyArray<LaserPoint>>([]);
  const [isActive, setIsActive] = useState(false);
  const isActiveRef = useRef(false);

  const append = useCallback((x: number, y: number) => {
    const point: LaserPoint = { x, y, createdAt: Date.now() };
    const next = pointsRef.current.slice(-MAX_POINTS_PER_TRAIL + 1);
    next.push(point);
    pointsRef.current = next;
  }, []);

  const end = useCallback(() => {
    setIsActive(false);
    isActiveRef.current = false;
  }, []);

  const prune = useCallback((maxAgeMs: number) => {
    const cutoff = Date.now() - maxAgeMs;
    const next = pointsRef.current.filter(p => p.createdAt >= cutoff);
    if (next.length !== pointsRef.current.length) {
      pointsRef.current = next;
    }
  }, []);

  const clear = useCallback(() => {
    if (pointsRef.current.length === 0) {
      setIsActive(false);
      isActiveRef.current = false;
      return;
    }
    pointsRef.current = [];
    setIsActive(false);
    isActiveRef.current = false;
  }, []);

  useEffect(() => {
    const handleStart = (event: Event) => {
      const detail = (event as CustomEvent<LaserStartDetail>).detail;
      if (!detail) return;
      pointsRef.current = [{ x: detail.x, y: detail.y, createdAt: Date.now() }];
      isActiveRef.current = true;
      setIsActive(true);
    };

    const handleMove = (event: Event) => {
      if (!isActiveRef.current) return;
      const detail = (event as CustomEvent<LaserMoveDetail>).detail;
      if (!detail) return;
      append(detail.x, detail.y);
    };

    const handleEnd = () => {
      isActiveRef.current = false;
      setIsActive(false);
    };

    window.addEventListener(LASER_EVENT_START, handleStart);
    window.addEventListener(LASER_EVENT_MOVE, handleMove);
    window.addEventListener(LASER_EVENT_END, handleEnd);

    return () => {
      window.removeEventListener(LASER_EVENT_START, handleStart);
      window.removeEventListener(LASER_EVENT_MOVE, handleMove);
      window.removeEventListener(LASER_EVENT_END, handleEnd);
    };
  }, [append]);

  return {
    points: pointsRef,
    isActive,
    append,
    end,
    prune,
    clear,
  };
}
