'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { DriplElement } from '@dripl/common';
import { CanvasBootstrap } from '@/components/canvas/CanvasBootstrap';
import { CanvasToolbar } from '@/components/canvas/CanvasToolbar';
import { CanvasControls } from '@/components/canvas/CanvasControls';
import { TopBar } from '@/components/canvas/TopBar';
import { useTheme } from '@/hooks/useTheme';
import { useAuth } from '@/app/context/AuthContext';
import { useCanvasStore } from '@/lib/store';
import { apiClient } from '@/lib/api';
import { generateThumbnail } from '@/utils/export';
import { HelpCircle } from 'lucide-react';
import HelpModal from '@/components/canvas/HelpModal';
import { readFileScene, storedFileSnapshot, type FileInitialData } from '@/lib/file-scene';

const CommandPalette = dynamic(
  () => import('@/components/canvas/CommandPalette').then(m => m.CommandPalette),
  { ssr: false }
);

export type { FileInitialData } from '@/lib/file-scene';

const AUTOSAVE_DEBOUNCE_MS = 800;
const CONFLICT_MESSAGE =
  'This file changed elsewhere. Reload it before saving over the newer version.';

const KEEPALIVE_BODY_LIMIT = 60_000;

type Viewport = { zoom: number; panX: number; panY: number };

function sceneSnapshot(elements: DriplElement[], viewport: Viewport): string {
  return JSON.stringify({ elements, appState: viewport });
}

function isSameViewport(a: Viewport | null, b: Viewport): boolean {
  return a !== null && a.zoom === b.zoom && a.panX === b.panX && a.panY === b.panY;
}

function laterUpdatedAt(current: string | null, next: string): string {
  if (current === null) return next;
  const currentMs = Date.parse(current);
  const nextMs = Date.parse(next);
  return Number.isFinite(currentMs) && Number.isFinite(nextMs) && nextMs < currentMs
    ? current
    : next;
}

export function FileCanvasRoute({
  fileId,
  fileName,
  updatedAt,
  initialData,
}: {
  fileId: string;
  fileName: string;
  updatedAt: string;
  initialData: FileInitialData;
}) {
  const { effectiveTheme } = useTheme();
  const { user } = useAuth();
  const setUserId = useCanvasStore(state => state.setUserId);
  const setFileMetadata = useCanvasStore(state => state.setFileMetadata);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  const hydratedRef = useRef(false);
  const sceneLoadedRef = useRef(false);
  const fileIdRef = useRef(fileId);
  fileIdRef.current = fileId;
  const serverPropsRef = useRef({ fileName, updatedAt, initialData });
  serverPropsRef.current = { fileName, updatedAt, initialData };
  const userRef = useRef(user);
  userRef.current = user;
  const saveErrorRef = useRef(saveError);
  saveErrorRef.current = saveError;
  const mountedRef = useRef(true);

  const lastSavedFileRef = useRef<FileInitialData | null>(null);
  const lastSavedSnapshotRef = useRef<string | null>(null);
  const lastThumbnailElementsRef = useRef<string | null>(null);
  const observedElementsRef = useRef<DriplElement[] | null>(null);
  const observedViewportRef = useRef<Viewport | null>(null);
  const autosaveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef(false);
  const fileUpdatedAtRef = useRef<string | null>(updatedAt);
  const saveConflictRef = useRef(false);
  const editGenerationRef = useRef(0);
  const appliedGenerationRef = useRef(0);
  const saveEpochRef = useRef(0);
  const inFlightRef = useRef(false);
  const performSaveRef = useRef<() => void>(() => {});

  useEffect(() => {
    saveEpochRef.current += 1;
    hydratedRef.current = false;
    sceneLoadedRef.current = false;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const store = useCanvasStore.getState();
    store.setElements([], { skipHistory: true });
    store.clearHistory();
    store.clearSelection();
    store.setClipboard([]);
    store.setViewport(1, 0, 0);
    setFileMetadata(fileId, serverPropsRef.current.fileName);

    observedElementsRef.current = null;
    observedViewportRef.current = null;
    lastSavedFileRef.current = null;
    lastSavedSnapshotRef.current = null;
    lastThumbnailElementsRef.current = null;
    pendingSaveRef.current = false;
    editGenerationRef.current = 0;
    appliedGenerationRef.current = 0;
    inFlightRef.current = false;
    fileUpdatedAtRef.current = serverPropsRef.current.updatedAt;
    saveConflictRef.current = false;
    setSaveError(null);

    hydratedRef.current = true;
  }, [fileId, setFileMetadata]);

  useEffect(() => {
    setFileMetadata(fileId, fileName);
  }, [fileId, fileName, setFileMetadata]);

  useEffect(() => {
    if (user) setUserId(user.id);
  }, [user, setUserId]);

  const handleSceneLoaded = useCallback(() => {
    if (!mountedRef.current || !hydratedRef.current) return;
    const state = useCanvasStore.getState();
    if (state.fileId !== fileIdRef.current) return;

    saveEpochRef.current += 1;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    inFlightRef.current = false;
    const viewport: Viewport = { zoom: state.zoom, panX: state.panX, panY: state.panY };
    observedElementsRef.current = state.elements;
    observedViewportRef.current = viewport;
    const { initialData: loadedFile, updatedAt: loadedRevision } = serverPropsRef.current;
    lastSavedFileRef.current = loadedFile;
    fileUpdatedAtRef.current = loadedRevision;
    lastSavedSnapshotRef.current = sceneSnapshot(state.elements, viewport);
    lastThumbnailElementsRef.current = JSON.stringify(state.elements);
    editGenerationRef.current = 0;
    appliedGenerationRef.current = 0;
    pendingSaveRef.current = false;
    saveConflictRef.current = false;
    setSaveError(null);
    sceneLoadedRef.current = true;
  }, []);

  const armAutosave = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      performSaveRef.current();
    }, AUTOSAVE_DEBOUNCE_MS);
  }, []);

  const performSave = useCallback(() => {
    if (!hydratedRef.current || !sceneLoadedRef.current || !userRef.current) return;
    if (saveErrorRef.current || saveConflictRef.current) return;

    const saveFileId = fileId;
    if (fileIdRef.current !== saveFileId) return;

    const state = useCanvasStore.getState();
    if (state.fileId !== saveFileId) return;

    const elementsToSave = state.elements;
    const viewport: Viewport = { zoom: state.zoom, panX: state.panX, panY: state.panY };
    const snapshot = sceneSnapshot(elementsToSave, viewport);

    if (snapshot === lastSavedSnapshotRef.current) {
      pendingSaveRef.current = false;
      return;
    }
    if (inFlightRef.current) {
      pendingSaveRef.current = true;
      return;
    }

    const generation = editGenerationRef.current;
    const saveEpoch = saveEpochRef.current;
    inFlightRef.current = true;
    let succeeded = false;

    const isCurrentSave = () =>
      mountedRef.current && fileIdRef.current === saveFileId && saveEpochRef.current === saveEpoch;

    const currentSnapshot = () => {
      const current = useCanvasStore.getState();
      if (current.fileId !== saveFileId) return null;
      return sceneSnapshot(current.elements, {
        zoom: current.zoom,
        panX: current.panX,
        panY: current.panY,
      });
    };

    const scheduleThumbnail = (elementsSaved: DriplElement[], savedGeneration: number) => {
      if (!isCurrentSave() || savedGeneration !== appliedGenerationRef.current) return;
      const elementsJson = JSON.stringify(elementsSaved);
      if (elementsJson === lastThumbnailElementsRef.current) return;
      lastThumbnailElementsRef.current = elementsJson;

      generateThumbnail(elementsSaved)
        .then(thumbnail => {
          if (!thumbnail || !isCurrentSave()) return;
          if (savedGeneration !== appliedGenerationRef.current) return;
          return apiClient
            .updateFile(saveFileId, {
              preview: thumbnail,
              expectedUpdatedAt: fileUpdatedAtRef.current ?? undefined,
            })
            .then(result => {
              if (!isCurrentSave()) return;
              if (savedGeneration !== appliedGenerationRef.current) return;
              fileUpdatedAtRef.current = laterUpdatedAt(
                fileUpdatedAtRef.current,
                result.file.updatedAt
              );
            })
            .catch(() => {});
        })
        .catch(() => {});
    };

    const applySaved = (
      nextUpdatedAt: string,
      savedFile: FileInitialData,
      savedSnapshot: string,
      savedGeneration: number
    ) => {
      if (!isCurrentSave()) return;
      if (savedGeneration < appliedGenerationRef.current) {
        const latest = currentSnapshot();
        pendingSaveRef.current =
          latest !== null &&
          lastSavedSnapshotRef.current !== null &&
          latest !== lastSavedSnapshotRef.current;
        return;
      }

      appliedGenerationRef.current = savedGeneration;
      fileUpdatedAtRef.current = laterUpdatedAt(fileUpdatedAtRef.current, nextUpdatedAt);
      lastSavedFileRef.current = savedFile;
      lastSavedSnapshotRef.current = savedSnapshot;

      const latest = currentSnapshot();
      pendingSaveRef.current = latest !== null && latest !== savedSnapshot;
      setSaveError(null);
      scheduleThumbnail(savedFile.elements, savedGeneration);
    };

    const saveContent = (content: FileInitialData) =>
      apiClient.updateFile(saveFileId, {
        content,
        expectedUpdatedAt: fileUpdatedAtRef.current ?? undefined,
      });

    const content = {
      elements: elementsToSave,
      appState: { ...lastSavedFileRef.current?.appState, ...viewport },
    };

    void (async () => {
      try {
        const saved = await saveContent(content);
        if (!isCurrentSave()) return;
        succeeded = true;
        applySaved(saved.file.updatedAt, content, snapshot, generation);
      } catch (error) {
        if (!isCurrentSave()) return;
        const status =
          typeof error === 'object' && error !== null
            ? (error as { status?: unknown }).status
            : undefined;
        const message = error instanceof Error ? error.message : 'Failed to save canvas';
        if (status === 409 || message.toLowerCase().includes('changed while saving')) {
          try {
            const latest = await apiClient.getFile(saveFileId);
            if (!isCurrentSave()) return;
            fileUpdatedAtRef.current = laterUpdatedAt(
              fileUpdatedAtRef.current,
              latest.file.updatedAt
            );
            const { elements, appState } = readFileScene(latest.file.content, latest.file.appState);
            // A retried write can land twice: the first attempt succeeded but
            // its response was lost (cold start or a dropped connection). If
            // the server already holds exactly what we tried to save, that is
            // success, not a conflict with someone else.
            if (
              elements &&
              storedFileSnapshot({ elements, appState }) === storedFileSnapshot(content)
            ) {
              succeeded = true;
              appliedGenerationRef.current = generation;
              lastSavedFileRef.current = content;
              lastSavedSnapshotRef.current = snapshot;
              pendingSaveRef.current = false;
              setSaveError(null);
              return;
            }
            const savedFile = lastSavedFileRef.current;
            if (
              elements &&
              savedFile &&
              storedFileSnapshot({ elements, appState }) === storedFileSnapshot(savedFile)
            ) {
              const retryState = useCanvasStore.getState();
              if (retryState.fileId !== saveFileId) return;
              const retryElements = retryState.elements;
              const retryViewport: Viewport = {
                zoom: retryState.zoom,
                panX: retryState.panX,
                panY: retryState.panY,
              };
              const retrySnapshot = sceneSnapshot(retryElements, retryViewport);
              if (retrySnapshot === lastSavedSnapshotRef.current) {
                succeeded = true;
                pendingSaveRef.current = false;
                setSaveError(null);
                return;
              }
              const retryGeneration = editGenerationRef.current;
              const retryContent = {
                elements: retryElements,
                appState: { ...lastSavedFileRef.current?.appState, ...retryViewport },
              };
              const retried = await saveContent(retryContent);
              if (!isCurrentSave()) return;
              succeeded = true;
              applySaved(retried.file.updatedAt, retryContent, retrySnapshot, retryGeneration);
              return;
            }
            saveConflictRef.current = true;
            pendingSaveRef.current = false;
            setSaveError(CONFLICT_MESSAGE);
          } catch {
            if (!isCurrentSave()) return;
            saveConflictRef.current = true;
            pendingSaveRef.current = false;
            setSaveError(CONFLICT_MESSAGE);
          }
          return;
        }
        pendingSaveRef.current = true;
        setSaveError(message);
      } finally {
        if (isCurrentSave()) {
          inFlightRef.current = false;
          if (succeeded && pendingSaveRef.current && !saveConflictRef.current) {
            armAutosave();
          }
        }
      }
    })();
  }, [armAutosave, fileId]);

  performSaveRef.current = performSave;

  const noteContentChange = useCallback(
    (state: ReturnType<typeof useCanvasStore.getState>) => {
      if (!hydratedRef.current || !sceneLoadedRef.current) return;
      if (!userRef.current || saveErrorRef.current || saveConflictRef.current) return;
      if (state.fileId !== fileIdRef.current) return;

      const viewport: Viewport = { zoom: state.zoom, panX: state.panX, panY: state.panY };
      if (
        state.elements === observedElementsRef.current &&
        isSameViewport(observedViewportRef.current, viewport)
      ) {
        return;
      }

      observedElementsRef.current = state.elements;
      observedViewportRef.current = viewport;
      editGenerationRef.current += 1;
      pendingSaveRef.current = true;
      armAutosave();
    },
    [armAutosave]
  );

  useEffect(() => useCanvasStore.subscribe(noteContentChange), [noteContentChange]);

  useEffect(() => {
    if (user) noteContentChange(useCanvasStore.getState());
  }, [user, noteContentChange]);

  const flushPendingSave = useCallback((keepalive: boolean) => {
    if (!mountedRef.current || !hydratedRef.current || !sceneLoadedRef.current) return;
    if (!userRef.current || saveConflictRef.current) return;

    const saveFileId = fileIdRef.current;
    const state = useCanvasStore.getState();
    if (state.fileId !== saveFileId) return;

    const viewport: Viewport = { zoom: state.zoom, panX: state.panX, panY: state.panY };
    const snapshot = sceneSnapshot(state.elements, viewport);
    if (snapshot === lastSavedSnapshotRef.current) {
      pendingSaveRef.current = false;
      return;
    }

    const body = {
      content: {
        elements: state.elements,
        appState: { ...lastSavedFileRef.current?.appState, ...viewport },
      },
      expectedUpdatedAt: fileUpdatedAtRef.current ?? undefined,
    };
    const flushEpoch = saveEpochRef.current;
    const flushGeneration = editGenerationRef.current;
    const isCurrentFlush = () =>
      mountedRef.current && fileIdRef.current === saveFileId && saveEpochRef.current === flushEpoch;

    pendingSaveRef.current = true;
    const serialized = JSON.stringify(body);
    const useKeepalive =
      keepalive && new TextEncoder().encode(serialized).length <= KEEPALIVE_BODY_LIMIT;
    void apiClient
      .updateFile(saveFileId, body, useKeepalive ? { keepalive: true } : undefined)
      .then(result => {
        if (!isCurrentFlush()) return;
        if (flushGeneration < appliedGenerationRef.current) return;
        if (
          laterUpdatedAt(fileUpdatedAtRef.current, result.file.updatedAt) !== result.file.updatedAt
        ) {
          return;
        }
        appliedGenerationRef.current = flushGeneration;
        fileUpdatedAtRef.current = result.file.updatedAt;
        lastSavedFileRef.current = body.content;
        lastSavedSnapshotRef.current = snapshot;
        const current = useCanvasStore.getState();
        const latest =
          current.fileId === saveFileId
            ? sceneSnapshot(current.elements, {
                zoom: current.zoom,
                panX: current.panX,
                panY: current.panY,
              })
            : null;
        pendingSaveRef.current = latest !== null && latest !== snapshot;
        if (latest === snapshot) {
          saveConflictRef.current = false;
          setSaveError(null);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onPageHide = () => flushPendingSave(true);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushPendingSave(true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushPendingSave]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      flushPendingSave(false);
      mountedRef.current = false;
    };
  }, [flushPendingSave]);

  return (
    <div
      className={`w-screen h-dvh relative overflow-clip ${effectiveTheme === 'dark' ? 'bg-[#121112]' : 'bg-[#f7f5f6]'}`}
    >
      <TopBar ownedFileId={fileId} />
      {saveError && (
        <div
          role="alert"
          className="absolute left-1/2 top-32 z-40 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-md lg:top-18 border border-[#F5C2B8] bg-[#FDF2F0] px-3 py-1.5 text-[12px] text-[#8B2A1A]"
        >
          <span>{saveError}</span>
          {saveError.startsWith('This file changed elsewhere') && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="ml-2 font-semibold underline"
            >
              Reload
            </button>
          )}
        </div>
      )}
      <CanvasBootstrap
        key={fileId}
        mode="file"
        initialData={{ elements: initialData.elements, appState: initialData.appState }}
        theme={effectiveTheme}
        replaceExisting
        onSceneLoaded={handleSceneLoaded}
      />
      <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 lg:top-4">
        <CanvasToolbar />
      </div>
      <div className="canvas-bottom-dock">
        <CanvasControls />
        <button
          type="button"
          onClick={() => setIsHelpOpen(true)}
          className="canvas-tool-button canvas-chrome-btn size-10"
          aria-label="Help"
        >
          <HelpCircle className="size-5" />
        </button>
      </div>

      <CommandPalette />
      <HelpModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />
    </div>
  );
}
