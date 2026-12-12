'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { HelpCircle } from 'lucide-react';
import { CanvasToolbar } from '@/components/canvas/CanvasToolbar';
import { CanvasControls } from '@/components/canvas/CanvasControls';
import { useTheme } from '@/hooks/useTheme';
import { TopBar } from '@/components/canvas/TopBar';
import { CanvasBootstrap } from '@/components/canvas/CanvasBootstrap';
import { CanvasErrorBoundary } from '@/components/canvas/CanvasErrorBoundary';
import HelpModal from '@/components/canvas/HelpModal';
import { useCanvasStore } from '@/lib/store';
import { useAuth } from '@/app/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { normalizeLegacyArrowBindings } from '@dripl/common/arrow-binding';
import { DriplElementSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { z } from 'zod';
import { LoadingState, WarningBanner, ErrorState } from '@/components/ui/ErrorState';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';

const CommandPalette = dynamic(
  () => import('@/components/canvas/CommandPalette').then(m => m.CommandPalette),
  { ssr: false }
);

function CanvasContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { effectiveTheme } = useTheme();
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const [showStorageWarning, setShowStorageWarning] = useState(false);
  const [canvasReady, setCanvasReady] = useState(false);
  const [snapshot, setSnapshot] = useState<{ id: string; data?: string; error?: string } | null>(
    null
  );
  const snapshotId = searchParams.get('snapshot');
  const currentSnapshot = snapshot && snapshot.id === snapshotId ? snapshot : null;
  const anonymousIdRef = useRef<string | null>(null);
  const panX = useCanvasStore(s => s.panX);
  const panY = useCanvasStore(s => s.panY);
  const setPan = useCanvasStore(s => s.setPan);
  const setElements = useCanvasStore(s => s.setElements);
  const setUserId = useCanvasStore(s => s.setUserId);
  const { user } = useAuth();
  const showScrollBack = panX !== 0 || panY !== 0;

  useEffect(() => {
    if (user?.id) {
      setUserId(user.id);
      return;
    }
    let anonymousId =
      anonymousIdRef.current ??
      (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'));
    try {
      anonymousId = localStorage.getItem('dripl_anon_id') || anonymousId;
      localStorage.setItem('dripl_anon_id', anonymousId);
    } catch {
      // An in-memory id still lets the local editor open when storage is blocked.
    }
    anonymousIdRef.current = anonymousId;
    setUserId(anonymousId);
  }, [user?.id, setUserId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Help is `?`; Ctrl+/ belongs to the command palette (TopBar + Menu both
      // advertise it, and CommandPalette opens on that dispatch). Binding Ctrl+/
      // here too opened Help *and* the palette on one chord.
      if (
        e.key === '?' &&
        !(
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest('input, textarea, select, [role="dialog"]'))
        )
      ) {
        e.preventDefault();
        setIsHelpOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    const handleOpenHelp = () => setIsHelpOpen(true);
    window.addEventListener('dripl:open-help', handleOpenHelp as EventListener);
    return () => window.removeEventListener('dripl:open-help', handleOpenHelp as EventListener);
  }, []);

  useEffect(() => {
    if (!snapshotId) return;

    const controller = new AbortController();
    const loadSnapshot = async () => {
      try {
        const response = await fetch(`/api/canvas/snapshots/${encodeURIComponent(snapshotId)}`, {
          signal: controller.signal,
        });
        if (response.status === 404 || response.status === 410) {
          if (!controller.signal.aborted) {
            setSnapshot({
              id: snapshotId,
              error: 'This shared canvas link is invalid or has expired.',
            });
          }
          return;
        }
        if (!response.ok) throw new Error('Snapshot request failed');

        const payload = (await response.json()) as { data?: unknown };
        if (typeof payload.data !== 'string') throw new Error('Invalid snapshot payload');
        if (!controller.signal.aborted) setSnapshot({ id: snapshotId, data: payload.data });
      } catch {
        if (!controller.signal.aborted) {
          setSnapshot({ id: snapshotId, error: 'This shared canvas could not be loaded.' });
        }
      }
    };
    void loadSnapshot();
    return () => controller.abort();
  }, [snapshotId]);

  useEffect(() => {
    if (snapshotId) return;
    if (typeof window === 'undefined') return;
    try {
      const probe = '__dripl-storage-test';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
    } catch {
      setShowStorageWarning(true);
    }
  }, [snapshotId]);

  const scrollBackToContent = useCallback(() => {
    setPan(0, 0);
  }, [setPan]);

  const dismissSnapshot = () => {
    setSnapshot(null);
    router.replace('/canvas');
  };

  const openSnapshot = () => {
    if (!canvasReady || currentSnapshot?.data === undefined) return;
    try {
      const decoded: unknown = JSON.parse(currentSnapshot.data);
      const parsed = z
        .array(DriplElementSchema)
        .max(MAX_SCENE_ELEMENTS)
        .parse(Array.isArray(decoded) ? decoded.map(normalizeLegacyArrowBindings) : decoded) as DriplElement[];
      const state = useCanvasStore.getState();
      setElements(parsed, { skipHistory: true });
      state.clearSelection();
      state.clearHistory();
      state.setZoom(1);
      state.setPan(0, 0);
      dismissSnapshot();
    } catch {
      setSnapshot({ id: currentSnapshot.id, error: 'This link contains an invalid canvas.' });
    }
  };

  return (
    <div className="w-screen h-dvh relative overflow-hidden bg-canvas-bg">
      {showStorageWarning && (
        <WarningBanner
          message="Local storage is unavailable. Export your canvas to keep a copy."
          onDismiss={() => setShowStorageWarning(false)}
          action={{
            label: 'Learn more',
            onClick: () =>
              window.open(
                'https://support.google.com/chrome/answer/95647',
                '_blank',
                'noopener,noreferrer'
              ),
          }}
          className="absolute top-4 left-1/2 -translate-x-1/2 z-210 pointer-events-auto"
        />
      )}
      <Dialog open={currentSnapshot !== null} onOpenChange={open => !open && dismissSnapshot()}>
        <DialogContent className="z-410 w-[calc(100%-2rem)] rounded-xl">
          {currentSnapshot?.error ? (
            <>
              <DialogTitle className="sr-only">Unable to load shared canvas</DialogTitle>
              <DialogDescription className="sr-only">
                Retry the link or return to your canvas.
              </DialogDescription>
              <ErrorState
                title="Unable to load shared canvas"
                message={currentSnapshot.error}
                onRetry={() => window.location.reload()}
                onDismiss={dismissSnapshot}
              />
            </>
          ) : (
            <>
              <DialogTitle>Load shared canvas?</DialogTitle>
              <DialogDescription>
                This replaces your canvas in this browser. Cancel to keep your current work.
              </DialogDescription>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={dismissSnapshot}>
                  Cancel
                </Button>
                <Button type="button" onClick={openSnapshot} disabled={!canvasReady}>
                  Load
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <CanvasErrorBoundary name="TopBar">
        <TopBar />
      </CanvasErrorBoundary>
      <CanvasBootstrap
        mode="local"
        theme={effectiveTheme}
        onSceneLoaded={() => setCanvasReady(true)}
      />

      <div className="absolute left-1/2 top-16 z-30 -translate-x-1/2 lg:top-4">
        <CanvasErrorBoundary name="CanvasToolbar">
          <CanvasToolbar />
        </CanvasErrorBoundary>
      </div>

      <div className="canvas-bottom-dock">
        {showScrollBack && (
          <button
            type="button"
            onClick={scrollBackToContent}
            className="canvas-bottom-dock-return canvas-chrome-btn px-4 py-2 text-sm font-medium"
            aria-label="Scroll back to content"
          >
            Scroll back to content
          </button>
        )}
        <CanvasErrorBoundary name="CanvasControls">
          <CanvasControls />
        </CanvasErrorBoundary>
        <button
          type="button"
          onClick={() => setIsHelpOpen(true)}
          className="canvas-tool-button canvas-chrome-btn size-10"
          aria-label="Help"
        >
          <HelpCircle className="size-5" />
        </button>
      </div>

      <CanvasErrorBoundary name="CommandPalette">
        <CommandPalette />
      </CanvasErrorBoundary>
      <HelpModal isOpen={isHelpOpen} onClose={() => setIsHelpOpen(false)} />
    </div>
  );
}

export default function CanvasPage(): React.ReactNode {
  return (
    <Suspense
      fallback={<LoadingState message="Loading canvas..." className="h-dvh bg-canvas-bg" />}
    >
      <CanvasContent />
    </Suspense>
  );
}
