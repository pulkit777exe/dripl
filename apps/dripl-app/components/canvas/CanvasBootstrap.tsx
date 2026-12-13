'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { toast, Toaster } from 'sonner';
import { logError, logWarn, type DriplElement } from '@dripl/common';

import RoughCanvas from '@/components/canvas/RoughCanvas';
import { CanvasErrorBoundary } from '@/components/canvas/CanvasErrorBoundary';
import { useCanvasStore } from '@/lib/store';
import { canvasRevision, LOCAL_CANVAS_ID, loadCanvasSnapshotFromIndexedDB } from '@/lib/canvas-db';
import {
  captureLocalCanvas,
  useCanvasPersistence,
  type LocalCanvasCheckpoint,
} from '@/hooks/canvas/useCanvasPersistence';
import {
  clearLocalCanvasRecovery,
  loadLocalCanvasFromStorage,
  loadLocalCanvasRecovery,
  readLocalCanvasStorageRevision,
  readLocalCanvasStorageValue,
  type LocalCanvasState,
} from '@/utils/localCanvasStorage';
import { loadInitialScene } from '@/lib/scene-loader';
import { restoreAppState, restoreElements, applyRestoredAppState } from '@/lib/scene';
import { startPerformanceObservers } from '@/utils/performance-observers';
import { downloadBlob, exportToDripl } from '@/utils/export';

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

type BaseProps = {
  theme: 'light' | 'dark';
  readOnly?: boolean;
};

type LocalModeProps = BaseProps & { mode: 'local'; onSceneLoaded?: () => void };
type RoomModeProps = BaseProps & {
  mode: 'room';
  roomSlug: string;
  shareToken?: string | null;
  preserveEncryptedBootstrap?: boolean;
};
type FileModeProps = BaseProps & {
  mode: 'file';
  initialData: unknown;
  replaceExisting?: boolean;
  onSceneLoaded?: () => void;
};

export type CanvasBootstrapProps = LocalModeProps | RoomModeProps | FileModeProps;

export function fileSceneKeyFor(initialData: unknown): string | null {
  if (!initialData) return null;
  const data = initialData as { elements?: unknown; appState?: unknown };
  const elements = Array.isArray(data.elements) ? (data.elements as DriplElement[]) : [];
  const ids = elements.map(element => `${element?.id ?? ''}@${element?.version ?? ''}`);
  let appStateKey = '';
  if (data.appState && typeof data.appState === 'object') {
    try {
      appStateKey = JSON.stringify(data.appState);
    } catch {
      appStateKey = '';
    }
  }
  return `${ids.join(',')}|${appStateKey}`;
}

function applyAppStateToStore(appState: Partial<LocalCanvasState> | null) {
  if (!appState) return;
  const store = useCanvasStore.getState();
  applyRestoredAppState(restoreAppState(appState), {
    setTheme: store.setTheme,
    setZoom: store.setZoom,
    setPan: store.setPan,
    setCurrentStrokeColor: store.setCurrentStrokeColor,
    setCurrentBackgroundColor: store.setCurrentBackgroundColor,
    setCurrentStrokeWidth: store.setCurrentStrokeWidth,
    setCurrentRoughness: store.setCurrentRoughness,
    setCurrentStrokeStyle: store.setCurrentStrokeStyle,
    setCurrentFillStyle: store.setCurrentFillStyle,
    setActiveTool: store.setActiveTool,
    setCanvasBackground: store.setCanvasBackground,
  });
}

async function readSavedLocalCanvas() {
  const indexed = await loadCanvasSnapshotFromIndexedDB(LOCAL_CANVAS_ID);
  const fallback = readLocalCanvasStorageValue();
  const local = loadLocalCanvasFromStorage(fallback);
  const useLocalScene =
    !indexed ||
    (local.elements !== null &&
      !local.elementsTruncated &&
      (local.lastModified ?? 0) > indexed.lastModified);
  const partial = useLocalScene && local.elementsTruncated === true;
  return {
    checkpoint: {
      indexed: canvasRevision(indexed),
      fallback: fallback && !local.appState && !local.storageUnavailable ? null : fallback,
      lastModified: Math.max(local.lastModified ?? 0, indexed?.lastModified ?? 0),
      recovering: false,
    } satisfies LocalCanvasCheckpoint,
    elements: useLocalScene ? local.elements : indexed.elements,
    appState: (useLocalScene ? local.appState : indexed.appState) ?? local.appState,
    selectedIds: (useLocalScene ? local.selectedIds : indexed.selectedIds) ?? local.selectedIds,
    partial,
    totalElements: local.totalElements,
  };
}

function showLocalScene(
  elements: DriplElement[] | null,
  appState: LocalCanvasState | null,
  selectedIds?: string[]
) {
  const store = useCanvasStore.getState();
  const restored = restoreElements(elements ?? []);
  store.setElements(restored, { skipHistory: true });
  store.clearHistory();
  const sceneIds = useCanvasStore.getState().elementsById;
  store.setSelectedIds(new Set(selectedIds?.filter(id => sceneIds.has(id))));
  applyAppStateToStore({ zoom: 1, panX: 0, panY: 0, canvasBackground: null, ...appState });
  return restored;
}

export function CanvasBootstrap(props: CanvasBootstrapProps) {
  const { theme, readOnly = false } = props;
  const { resolvedTheme } = useTheme();
  const mode = props.mode;
  const onSceneLoadedRef = useRef<(() => void) | undefined>(undefined);
  onSceneLoadedRef.current = props.mode === 'room' ? undefined : props.onSceneLoaded;

  useEffect(() => {
    const store = useCanvasStore.getState();
    const current = store.currentStrokeColor.toLowerCase();
    if (
      current === '#000' ||
      current === '#000000' ||
      current === '#1e1e1e' ||
      current === '#fff' ||
      current === '#ffffff' ||
      current === 'black' ||
      current === 'white'
    ) {
      store.setCurrentStrokeColor('#1e1e1e');
    }
  }, [resolvedTheme]);

  useEffect(() => startPerformanceObservers(), []);

  const setElements = useCanvasStore(state => state.setElements);
  const setRoomSlug = useCanvasStore(state => state.setRoomSlug);
  const setReadOnly = useCanvasStore(state => state.setReadOnly);

  useEffect(() => {
    setReadOnly(readOnly);
    return () => setReadOnly(false);
  }, [readOnly, setReadOnly]);

  const [isInitialized, setIsInitialized] = useState(false);
  const [partialLocalSave, setPartialLocalSave] = useState(false);
  const [localCheckpoint, setLocalCheckpoint] = useState<LocalCanvasCheckpoint | null>(null);
  const [openingLatest, setOpeningLatest] = useState(false);
  const activeLocalCheckpoint = mode === 'local' && !readOnly ? localCheckpoint : null;
  const saveIssue = useCanvasPersistence(activeLocalCheckpoint, theme);
  const activeLocalCheckpointRef = useRef(activeLocalCheckpoint);
  useIsomorphicLayoutEffect(() => {
    activeLocalCheckpointRef.current = activeLocalCheckpoint;
    return () => {
      activeLocalCheckpointRef.current = null;
    };
  }, [activeLocalCheckpoint]);
  const initialElementsRef = useRef<DriplElement[] | null>(null);
  const rawFileInitialData = mode === 'file' ? (props as FileModeProps).initialData : null;
  const fileSceneKey = fileSceneKeyFor(rawFileInitialData);
  if (initialElementsRef.current === null) {
    initialElementsRef.current = useCanvasStore.getState().elements;
  }

  const roomSlug = mode === 'room' ? (props as RoomModeProps).roomSlug : null;
  const shareToken = mode === 'room' ? ((props as RoomModeProps).shareToken ?? null) : null;
  const replaceExisting =
    mode === 'file' ? (props as FileModeProps).replaceExisting === true : false;

  useIsomorphicLayoutEffect(() => {
    if (mode === 'room' && !shareToken) {
      useCanvasStore.getState().setElements([], { skipHistory: true });
      useCanvasStore.getState().clearSelection();
    }
  }, [mode, roomSlug, shareToken]);

  useEffect(() => {
    setRoomSlug(roomSlug);
  }, [roomSlug, setRoomSlug]);

  useEffect(() => {
    let cancelled = false;
    let promptModal: HTMLDivElement | null = null;
    const bootstrap = async () => {
      if (mode === 'local') {
        const saved = await readSavedLocalCanvas();
        if (cancelled) return;
        const storedRecovery = loadLocalCanvasRecovery();
        const fallbackRevision =
          saved.checkpoint.fallback === null
            ? null
            : readLocalCanvasStorageRevision(saved.checkpoint.fallback ?? null);
        const previousSaveCompleted =
          storedRecovery?.pendingRevision !== undefined &&
          (storedRecovery.pendingRevision === saved.checkpoint.indexed ||
            storedRecovery.pendingRevision === fallbackRevision);
        const recovery = previousSaveCompleted ? null : storedRecovery;
        if (previousSaveCompleted) clearLocalCanvasRecovery();
        const resumeRecovery =
          recovery !== null &&
          recovery.indexedRevision === saved.checkpoint.indexed &&
          recovery.fallbackRevision !== undefined &&
          recovery.fallbackRevision === fallbackRevision;
        const source = recovery ?? saved;
        const initialElements = showLocalScene(
          source.elements,
          source.appState,
          source.selectedIds
        );
        setLocalCheckpoint({ ...saved.checkpoint, recovering: recovery !== null, resumeRecovery });
        setPartialLocalSave(!recovery && saved.partial);
        if (!recovery && saved.partial) {
          logWarn(
            JSON.stringify({
              level: 'warn',
              event: 'local_canvas_truncated',
              restoredElements: initialElements.length,
              totalElements: saved.totalElements ?? null,
            })
          );
        }
        onSceneLoadedRef.current?.();
        setIsInitialized(true);
        return;
      }
      if (mode === 'room') {
        if (!cancelled) setIsInitialized(true);
        return;
      }
      if (mode === 'file') {
        const scene = await loadInitialScene({
          source: 'file',
          initialData: rawFileInitialData,
        });
        if (cancelled || !scene) {
          setIsInitialized(true);
          return;
        }
        const initialElements = initialElementsRef.current || [];
        if (initialElements.length > 0 && scene.elements.length > 0 && !replaceExisting) {
          const shouldOverride = await new Promise<boolean>(resolve => {
            const modal = document.createElement('div');
            promptModal = modal;
            modal.className =
              'fixed inset-0 bg-black/60 z-100 flex items-center justify-center p-4';
            modal.innerHTML =
              '<div class="w-full max-w-2xl bg-[#232329] rounded-xl border border-[#3f3f46] shadow-2xl p-6"><h2 class="text-xl font-semibold text-white mb-4">Load from link</h2><p class="text-gray-400 mb-4">This will replace your current content.</p><div class="flex gap-3 justify-end"><button class="px-4 py-2 text-gray-400 cancel-btn">Cancel</button><button class="px-6 py-2 bg-[#8b5cf6] text-white rounded-lg replace-btn">Replace</button></div></div>';
            document.body.appendChild(modal);

            const cleanup = () => {
              if (modal.parentElement) document.body.removeChild(modal);
            };
            modal.querySelector('.cancel-btn')?.addEventListener('click', () => {
              resolve(false);
              cleanup();
            });
            modal.querySelector('.replace-btn')?.addEventListener('click', () => {
              resolve(true);
              cleanup();
            });
            modal.addEventListener('click', e => {
              if (e.target === modal) {
                resolve(false);
                cleanup();
              }
            });
          });
          if (!shouldOverride || cancelled) {
            setIsInitialized(true);
            return;
          }
        }
        setElements(scene.elements, { skipHistory: true });
        applyAppStateToStore((scene.appState || null) as Partial<LocalCanvasState> | null);
        if (!cancelled) {
          onSceneLoadedRef.current?.();
          setIsInitialized(true);
        }
      }
    };
    bootstrap().catch((err: unknown) => {
      logError(
        JSON.stringify({
          level: 'error',
          event: 'canvas_bootstrap_failed',
          mode,
          error: err instanceof Error ? err.message : String(err),
        })
      );
      if (!cancelled) {
        if (mode === 'local') onSceneLoadedRef.current?.();
        setIsInitialized(true);
      }
    });
    return () => {
      cancelled = true;
      promptModal?.remove();
    };
  }, [fileSceneKey, mode, replaceExisting, roomSlug, setElements]);

  const openLatestSave = async () => {
    const checkpoint = activeLocalCheckpointRef.current;
    if (!checkpoint) return;
    setOpeningLatest(true);
    try {
      const saved = await readSavedLocalCanvas();
      if (activeLocalCheckpointRef.current !== checkpoint) return;
      if (!saved.elements) {
        toast.error('The saved canvas is unavailable. This tab’s copy is still open.');
        return;
      }
      checkpoint.retired = true;
      clearLocalCanvasRecovery();
      showLocalScene(saved.elements, saved.appState, saved.selectedIds);
      setPartialLocalSave(saved.partial);
      setLocalCheckpoint(saved.checkpoint);
    } catch {
      if (activeLocalCheckpointRef.current === checkpoint) {
        toast.error('The saved canvas is unavailable. This tab’s copy is still open.');
      }
    } finally {
      if (activeLocalCheckpointRef.current === checkpoint) setOpeningLatest(false);
    }
  };

  if (!isInitialized) {
    return (
      <div
        className="relative w-full h-full flex items-center justify-center"
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <div
          className="rounded-lg px-4 py-2 text-sm shadow-sm"
          style={{
            backgroundColor: 'var(--color-card)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-muted-foreground)',
          }}
        >
          Loading canvas...
        </div>
      </div>
    );
  }

  return (
    <CanvasErrorBoundary name="RoughCanvas">
      <Toaster theme={resolvedTheme === 'dark' ? 'dark' : 'light'} position="bottom-center" />
      {mode === 'local' && saveIssue && (
        <div className="absolute bottom-24 left-1/2 z-40 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-lg border bg-[var(--color-panel-bg)] px-4 py-3 text-sm shadow">
          <p role="status">
            {saveIssue === 'unavailable'
              ? 'This canvas could not be saved in your browser.'
              : localCheckpoint?.recovering
                ? 'Recovered an unsaved copy from this tab. Autosave is paused.'
                : 'Another tab saved a newer canvas. Autosave is paused in this tab.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            <button
              type="button"
              className="underline"
              onClick={() => {
                const { elements, appState } = captureLocalCanvas(theme);
                downloadBlob(exportToDripl(elements, appState), 'dripl-recovered-canvas.dripl');
              }}
            >
              Download this copy
            </button>
            {saveIssue === 'conflict' && (
              <button
                type="button"
                className="underline"
                disabled={openingLatest}
                onClick={() => void openLatestSave()}
              >
                {openingLatest ? 'Opening saved canvas…' : 'Replace with saved canvas'}
              </button>
            )}
          </div>
        </div>
      )}
      {mode === 'local' && partialLocalSave && (
        <div
          role="status"
          className="absolute bottom-20 left-1/2 z-40 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg border bg-[var(--color-panel-bg)] px-3 py-2 text-sm shadow"
        >
          <span>Only part of the browser’s saved canvas could be recovered.</span>
          <button type="button" onClick={() => setPartialLocalSave(false)} className="underline">
            Dismiss
          </button>
        </div>
      )}
      <RoughCanvas
        roomSlug={mode === 'room' ? roomSlug : null}
        theme={theme}
        shareToken={shareToken}
        preserveEncryptedBootstrap={props.mode === 'room' && props.preserveEncryptedBootstrap}
        isLocalCanvas={mode === 'local'}
      />
    </CanvasErrorBoundary>
  );
}
