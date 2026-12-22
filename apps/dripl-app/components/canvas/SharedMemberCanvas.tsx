'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { CanvasBootstrap } from './CanvasBootstrap';
import { CanvasControls } from './CanvasControls';
import { CanvasToolbar } from './CanvasToolbar';
import { useTheme } from '@/hooks/useTheme';
import { useCanvasStore } from '@/lib/store';

export function SharedMemberCanvas({ file }: { file: { id: string; name: string } }) {
  const { effectiveTheme } = useTheme();
  const connected = useCanvasStore(state => state.isConnected);
  const readOnly = useCanvasStore(state => state.readOnly);
  const canEdit = connected && !readOnly;
  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-background">
      <CanvasBootstrap mode="room" roomSlug={file.id} theme={effectiveTheme} readOnly />
      <header className="canvas-chrome-group absolute left-4 top-4 z-30 flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl px-3 py-2">
        <Link href="/dashboard/folders" aria-label="Back to shared canvases">
          <ArrowLeft className="size-4" />
        </Link>
        <h1 className="truncate text-sm font-medium">{file.name}</h1>
      </header>
      {canEdit && (
        <div className="absolute left-1/2 top-16 z-30 -translate-x-1/2">
          <CanvasToolbar />
        </div>
      )}
      <div className="canvas-bottom-dock">
        <CanvasControls />
      </div>
    </main>
  );
}
