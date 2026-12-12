'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { saveLocalCanvasToIndexedDB, type CanvasRevision } from '@/lib/canvas-db';
import { useCanvasStore } from '@/lib/store';
import {
  clearLocalCanvasRecovery,
  readLocalCanvasStorageRevision,
  readLocalCanvasStorageValue,
  saveLocalCanvasRecovery,
  saveLocalCanvasToStorage,
  type LocalCanvasState,
} from '@/utils/localCanvasStorage';

export interface LocalCanvasCheckpoint {
  indexed: CanvasRevision;
  fallback: string | null | undefined;
  lastModified: number;
  recovering: boolean;
  resumeRecovery?: boolean;
  retired?: boolean;
}

type SaveIssue = 'conflict' | 'unavailable';

export function captureLocalCanvas(theme: LocalCanvasState['theme']) {
  const state = useCanvasStore.getState();
  return {
    elements: state.elements,
    selectedIds: [...state.selectedIds],
    appState: {
      theme,
      zoom: state.zoom,
      panX: state.panX,
      panY: state.panY,
      currentStrokeColor: state.currentStrokeColor,
      currentBackgroundColor: state.currentBackgroundColor,
      currentStrokeWidth: state.currentStrokeWidth,
      currentRoughness: state.currentRoughness,
      currentStrokeStyle: state.currentStrokeStyle,
      currentFillStyle: state.currentFillStyle,
      canvasBackground: state.canvasBackground,
      activeTool: state.activeTool,
    } satisfies LocalCanvasState,
  };
}

function gestureInProgress() {
  const state = useCanvasStore.getState();
  return (
    state.isDrawing || state.isDragging || state.isPanning || state.isResizing || state.isRotating
  );
}

export function useCanvasPersistence(
  checkpoint: LocalCanvasCheckpoint | null,
  theme: LocalCanvasState['theme']
): SaveIssue | null {
  const latestTheme = useRef(theme);
  latestTheme.current = theme;
  const [issue, setIssue] = useState<{ checkpoint: LocalCanvasCheckpoint; reason: SaveIssue }>();

  useLayoutEffect(() => {
    if (!checkpoint) return;

    let { indexed, fallback, lastModified } = checkpoint;
    let dirty = checkpoint.recovering;
    let conflicted = checkpoint.recovering && !checkpoint.resumeRecovery;
    let inFlight = false;
    let disposed = false;
    let changes = 0;
    let recoveryValue: string | undefined;
    let pending: { changes: number; revision: string } | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const fallbackChanged = () => {
      const current = readLocalCanvasStorageValue();
      if (current === undefined || current === (fallback ?? null)) return false;
      if (typeof indexed === 'string' && readLocalCanvasStorageRevision(current) === indexed) {
        fallback = current;
        return false;
      }
      return true;
    };

    const stageRecovery = () => {
      recoveryValue = saveLocalCanvasRecovery({
        ...captureLocalCanvas(latestTheme.current),
        indexedRevision: indexed,
        fallbackRevision:
          fallback === null ? null : readLocalCanvasStorageRevision(fallback ?? null),
        pendingRevision: pending?.changes === changes ? pending.revision : undefined,
      });
    };

    const pause = (reason: SaveIssue) => {
      if (reason === 'conflict') conflicted = true;
      if (disposed) return;
      stageRecovery();
      setIssue({ checkpoint, reason });
    };

    const flush = async () => {
      if (!dirty || inFlight || conflicted) return;
      const scene = captureLocalCanvas(latestTheme.current);
      const pendingChanges = changes;
      const revision = uuidv4();
      const timestamp = Math.max(Date.now(), lastModified + 1);
      const saveRevision = async () => {
        if (fallbackChanged()) {
          pause('conflict');
          return;
        }
        const result = await saveLocalCanvasToIndexedDB(
          { ...scene, lastModified: timestamp, revision },
          indexed,
          fallbackChanged
        );
        if (result === 'conflict') {
          pause('conflict');
          return;
        }
        if (result === 'saved') indexed = revision;

        const mirror = saveLocalCanvasToStorage(scene.elements, scene.appState, scene.selectedIds, {
          expectedValue: fallback,
          lastModified: timestamp,
          revision,
        });
        if ('conflict' in mirror && mirror.conflict) {
          pause('conflict');
          return;
        }
        if (mirror.ok) fallback = mirror.value;
        if (result === 'unavailable' && !mirror.ok) {
          pause('unavailable');
          return;
        }

        lastModified = timestamp;
        dirty = changes !== pendingChanges;
        if (!dirty && recoveryValue) clearLocalCanvasRecovery(recoveryValue);
        if (!disposed) setIssue(undefined);
      };

      inFlight = true;
      pending = { changes: pendingChanges, revision };
      try {
        if (navigator.locks?.request) {
          await navigator.locks.request('dripl:local-canvas-save', saveRevision);
        } else {
          await saveRevision();
        }
      } catch {
        pause('unavailable');
      } finally {
        inFlight = false;
        pending = undefined;
        if (!disposed && !conflicted && dirty && changes !== pendingChanges) schedule();
      }
    };

    const schedule = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (gestureInProgress()) schedule();
        else if (conflicted) stageRecovery();
        else void flush();
      }, 500);
    };

    const unsubscribe = useCanvasStore.subscribe((state, previous) => {
      if (
        state.elements !== previous.elements ||
        state.zoom !== previous.zoom ||
        state.panX !== previous.panX ||
        state.panY !== previous.panY ||
        state.canvasBackground !== previous.canvasBackground ||
        state.currentStrokeColor !== previous.currentStrokeColor ||
        state.currentBackgroundColor !== previous.currentBackgroundColor ||
        state.currentStrokeWidth !== previous.currentStrokeWidth ||
        state.currentRoughness !== previous.currentRoughness ||
        state.currentStrokeStyle !== previous.currentStrokeStyle ||
        state.currentFillStyle !== previous.currentFillStyle ||
        state.activeTool !== previous.activeTool ||
        state.selectedIds !== previous.selectedIds
      ) {
        dirty = true;
        changes += 1;
        schedule();
      }
    });
    if (checkpoint.resumeRecovery) {
      stageRecovery();
      schedule();
    }

    const stagePendingSave = () => {
      if (!dirty || gestureInProgress() || checkpoint.retired) return;
      // Keep a copy scoped to this tab until the asynchronous transaction
      // completes. A reload can recover it without writing to the shared save.
      void flush();
      stageRecovery();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      stagePendingSave();
      if (dirty && (conflicted || !recoveryValue)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') stagePendingSave();
    };

    window.addEventListener('pagehide', stagePendingSave);
    window.addEventListener('beforeunload', beforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearTimeout(timeout);
      unsubscribe();
      // Capture before the next route replaces the shared canvas store.
      stagePendingSave();
      disposed = true;
      window.removeEventListener('pagehide', stagePendingSave);
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [checkpoint]);

  if (checkpoint && issue?.checkpoint === checkpoint) return issue.reason;
  return checkpoint?.recovering && !checkpoint.resumeRecovery ? 'conflict' : null;
}
