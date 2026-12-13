'use client';

import { useCallback, useEffect, useRef } from 'react';

export const GESTURE_LOCK_HEARTBEAT_MS = 5_000;

export function useGestureLocks(
  lockElement: (id: string) => void,
  unlockElement: (id: string) => void,
  heartbeatLockElement: (id: string) => void = () => {}
) {
  const activeGestureLocksRef = useRef<Set<string>>(new Set());
  const heartbeatTimerRef = useRef<number | null>(null);
  const heartbeatRef = useRef(heartbeatLockElement);
  heartbeatRef.current = heartbeatLockElement;

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current !== null) {
      window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const ensureHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current !== null) return;
    heartbeatTimerRef.current = window.setInterval(() => {
      activeGestureLocksRef.current.forEach(id => {
        heartbeatRef.current(id);
      });
    }, GESTURE_LOCK_HEARTBEAT_MS);
  }, []);

  useEffect(() => stopHeartbeat, [stopHeartbeat]);

  const lockElementsForGesture = useCallback(
    (ids: Iterable<string>) => {
      for (const id of ids) {
        activeGestureLocksRef.current.add(id);
        lockElement(id);
      }
      if (activeGestureLocksRef.current.size > 0) ensureHeartbeat();
    },
    [lockElement, ensureHeartbeat]
  );

  const unlockGestureElements = useCallback(() => {
    activeGestureLocksRef.current.forEach(id => {
      unlockElement(id);
    });
    activeGestureLocksRef.current.clear();
    stopHeartbeat();
  }, [unlockElement, stopHeartbeat]);

  const isGestureLocked = useCallback((id: string) => activeGestureLocksRef.current.has(id), []);

  return {
    activeGestureLocksRef,
    lockElementsForGesture,
    unlockGestureElements,
    isGestureLocked,
  };
}
