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
  /** Replace a cached scene without showing the interactive confirmation. */
  replaceExisting?: boolean;
  /**
   * Called once the file scene has actually been applied to the store.
   *
   * File autosave needs a deterministic "baseline now" signal: the store is
   * empty until the asynchronous load lands, so baselining at mount records
   * `[]` and writes the loaded scene back as if it were an edit.
   */
  onSceneLoaded?: () => void;
};

export type CanvasBootstrapProps = LocalModeProps | RoomModeProps | FileModeProps;

/**
 * A stable string identifying a file scene by content.
 *
 * Element ids and versions, plus the serialized app state, are what make two
 * file scenes the same scene. This exists because a props object cannot: React
 * builds a fresh one per parent render, so any effect keyed on the `initialData`
 * object restarts on every parent render. Exported for tests, which pin the
 * property that matters — equal scenes must produce equal keys, so the key can
 * be used as an effect dependency without re-running on an unrelated render.
 */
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
      // A non-serializable app state cannot be compared by value; leaving the
      // key empty means such a scene reloads on every parent render, which is
      // the pre-fix behaviour rather than a new failure mode.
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
  // The callback identity is allowed to change without restarting the load;
  // the bootstrap effect itself must stay keyed on the scene, not on props.
  const onSceneLoadedRef = useRef<(() => void) | undefined>(undefined);
  onSceneLoadedRef.current = props.mode === 'room' ? undefined : props.onSceneLoaded;

  useEffect(() => {
    const store = useCanvasStore.getState();
    const current = store.currentStrokeColor.toLowerCase();
    // Storage is theme-neutral: Excalidraw's dark-mode filter turns the
    // near-black default into a light stroke at render time. Writing white
    // here would be transformed back to near-black and disappear on the dark
    // canvas, which is exactly the regression this guard prevents.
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
  /**
   * The scene this mount is responsible for loading, kept by identity so the
   * bootstrap effect cannot be restarted by a parent that re-renders with an
   * equivalent-but-new `initialData` object.
   *
   * `initialData` arrives as a prop, and a props object is a new reference on
   * every parent render. The bootstrap effect must not therefore depend on it
   * directly: it applies the file scene with `setElements`, which replaces the
   * store's element array, which re-renders the parent, which produces a new
   * `initialData`, which re-runs the effect. That cycle has no fixed point, so
   * with any non-empty scene the page never yields — the main thread runs
   * React commits back to back, allocates the scene per pass, and grows without
   * bound. An empty scene did not reproduce because `setElements([])` leaves an
   * array that shallow-compares equal to itself, so the parent never re-renders
   * and the cycle has nothing to drive it.
   *
   * Keying the effect on the *contents* rather than the object identity fixes
   * it without changing which scene is loaded: a genuinely new scene (a
   * navigation to another file) still changes the key and still reloads.
   */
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
    // A newly opened authenticated room must not briefly render the previous
    // canvas from the global store while its WebSocket initial sync is pending.
    // Shared file pages have already validated/decrypted their scene and are
    // therefore left intact until the server confirms it.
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
    // The prompt this effect run appended, held so the teardown can remove *its own*.
    //
    // The previous version swept the document with
    // `querySelector('.fixed.inset-0.bg-black\\/60.z-100')` after the prompt resolved.
    // That could never clean the orphan it was written for: every `resolve` path calls
    // `cleanup()` first, so by the time the `await` resumed the modal was already gone
    // and the query only matched a *different* instance's prompt. Answering a dead
    // instance's prompt therefore removed the live one, whose promise then never
    // resolved and whose canvas could never load. Removing the element this run created
    // fixes the leak the sweep was after and cannot touch anyone else's modal.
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
          // This copy is the fallback used when IndexedDB is unavailable. Say so
          // rather than letting a partial scene look like a complete one.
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
          // Read from the closure, not from a ref: React invokes the effect
          // body from the render that scheduled it, so this is the scene that
          // matched `fileSceneKey`, and a later parent render cannot swap it
          // out from under a run already in flight.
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
        // Always load the file scene, even when it's empty, so we don't
        // keep stale elements from a previously opened canvas.
        setElements(scene.elements, { skipHistory: true });
        applyAppStateToStore((scene.appState || null) as Partial<LocalCanvasState> | null);
        if (!cancelled) {
          // The store now holds exactly what the canvas will show; this is the
          // only point at which the file autosave may take its baseline.
          onSceneLoadedRef.current?.();
          setIsInitialized(true);
        }
      }
    };
    bootstrap().catch((err: unknown) => {
      // Every read on this path is fallible — a private-mode IndexedDB, a
      // corrupt shared-file payload, a revoked storage grant — and an
      // unhandled rejection here left the user staring at "Loading canvas..."
      // for the rest of the session with nothing in the log. Report it through
      // the repo's logging boundary and still leave the spinner: an empty
      // canvas the user can see and fix beats an infinite one.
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
      // The prompt is appended imperatively and outlives the React tree, so teardown
      // has to take it with it. Without this an unmount while the prompt is up leaves
      // an unclickable overlay on screen for the rest of the session.
      promptModal?.remove();
    };
    // `fileSceneKey` identifies the scene by content, standing in for the
    // `initialData` object — see its definition above. Listing `rawFileInitialData`
    // here would reintroduce the exact cycle this key exists to break.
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
