'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/app/context/AuthContext';
import {
  readShapeLibrary,
  shapeLibraryPrefix,
  type SavedShapeSet,
} from '@/app/library/shape-library';
import { BUILT_IN_SHAPES } from '@/lib/canvas-catalogue';
import { insertCopies } from '@/lib/canvas/insert-copies';
import { useCanvasStore } from '@/lib/store';
import { ScenePreview } from '@/components/catalogue/ScenePreview';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader } from './CanvasDialogChrome';

export function ShapeLibraryModal({ onClose }: { onClose: () => void }) {
  const { user, loading } = useAuth();
  const [saved, setSaved] = useState<{ prefix: string; items: SavedShapeSet[] } | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const prefix = shapeLibraryPrefix(user?.id);

  useEffect(() => {
    if (loading) return;
    try {
      setSaved({ prefix, items: readShapeLibrary(window.localStorage, prefix) });
      setError('');
    } catch {
      setSaved(null);
      setError('Saved shapes are unavailable in this browser.');
    }
  }, [loading, prefix]);

  const items = [
    ...BUILT_IN_SHAPES,
    ...(!loading && saved?.prefix === prefix ? saved.items : []),
  ].filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase()));

  function insert(item: SavedShapeSet) {
    if (
      !insertCopies(
        item.elements.filter(element => !element.isDeleted),
        true
      )
    )
      return;
    useCanvasStore.getState().setActiveTool('select');
    onClose();
  }

  return (
    <CanvasModal
      onClose={onClose}
      labelledBy="shape-library-title"
      contentClassName="w-full max-w-xl rounded-xl border border-[var(--color-panel-border)] bg-[var(--color-panel-bg)] shadow-xl"
    >
      <CanvasDialogHeader
        id="shape-library-title"
        title="Shape library"
        closeLabel="Close shape library"
        onClose={onClose}
      />

      <div className="space-y-4 p-5">
        <input
          aria-label="Search shapes"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Search shapes"
          className="w-full rounded-lg border border-[var(--color-panel-border)] bg-transparent px-3 py-2 text-sm"
        />
        {error && (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {items.map(item => (
            <button
              key={`${item.id}:${item.name}`}
              type="button"
              onClick={() => insert(item)}
              aria-label={`Insert ${item.name}`}
              className="overflow-hidden rounded-lg border border-[var(--color-panel-border)] text-left hover:bg-secondary"
            >
              <ScenePreview elements={item.elements} />
              <span className="block p-3 text-sm font-medium">{item.name}</span>
            </button>
          ))}
        </div>
        {!items.length && <p className="text-sm opacity-75">No matching shapes.</p>}
      </div>
    </CanvasModal>
  );
}
