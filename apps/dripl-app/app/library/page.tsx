'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Copy, Download, Trash2, Upload } from 'lucide-react';
import { useAuth } from '@/app/context/AuthContext';
import { CatalogueHeader } from '@/components/catalogue/CatalogueHeader';
import { ScenePreview } from '@/components/catalogue/ScenePreview';
import { useCreateCatalogueCanvas } from '@/hooks/useCreateCatalogueCanvas';
import { BUILT_IN_SHAPES, type CanvasStarter } from '@/lib/canvas-catalogue';
import { downloadBlob, exportToDripl } from '@/utils/export';
import {
  importShapeSet,
  readShapeLibrary,
  saveShapeSet,
  shapeLibraryPrefix,
  type SavedShapeSet,
} from './shape-library';

export default function LibraryPage() {
  const { user, loading } = useAuth();
  const prefix = shapeLibraryPrefix(user?.id);

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <CatalogueHeader
        title="Shape library"
        description="Copy ready-made shapes into a canvas or import your own .dripl drawings to reuse on this browser."
        navigation={{ href: '/templates', label: 'Templates' }}
      />
      {loading ? (
        <p role="status" className="mx-auto max-w-6xl px-4 py-6 text-sm sm:px-8">
          Loading library…
        </p>
      ) : (
        <LibraryCollection key={prefix} prefix={prefix} />
      )}
    </div>
  );
}

function LibraryCollection({ prefix }: { prefix: string }) {
  const { createCanvas, pendingId, error: createError } = useCreateCatalogueCanvas('/library');
  const [saved, setSaved] = useState<SavedShapeSet[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function refresh() {
      try {
        setSaved(readShapeLibrary(window.localStorage, prefix));
      } catch {
        setError(
          'Your browser storage is unavailable. You can still copy and download built-in shapes.'
        );
      }
    }

    function sync(event: StorageEvent) {
      if (event.key === null || event.key.startsWith(prefix)) refresh();
    }

    refresh();
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [prefix]);

  const query = search.trim().toLowerCase();
  const matches = (item: { name: string; description?: string }) =>
    `${item.name} ${item.description ?? ''}`.toLowerCase().includes(query);
  const builtIn = BUILT_IN_SHAPES.filter(matches);
  const imported = saved.filter(matches);

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    setError('');
    setStatus('');
    setImporting(true);
    try {
      const entry = await importShapeSet(file);
      try {
        saveShapeSet(window.localStorage, prefix, entry);
        setSaved(readShapeLibrary(window.localStorage, prefix));
      } catch {
        throw new Error('Could not save this drawing. Browser storage may be full or unavailable.');
      }
      setSearch('');
      setStatus(`Added ${entry.name} to your library.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not import this drawing.');
    } finally {
      setImporting(false);
    }
  }

  async function copyShapes(item: CanvasStarter | SavedShapeSet) {
    setError('');
    setStatus('');
    try {
      await navigator.clipboard.writeText(JSON.stringify(item.elements));
      setStatus(`Copied ${item.name}. Paste it into any editable Dripl canvas.`);
    } catch {
      setError(
        'Could not access the clipboard. Download the .dripl file and import it in the editor.'
      );
    }
  }

  function removeShapes(item: SavedShapeSet) {
    if (!window.confirm(`Remove “${item.name}” from your library?`)) return;
    setError('');
    setStatus('');
    try {
      window.localStorage.removeItem(prefix + item.id);
      setSaved(readShapeLibrary(window.localStorage, prefix));
      setStatus(`Removed ${item.name} from your library.`);
    } catch {
      setError('Could not remove this drawing from browser storage.');
    }
  }

  function renderCard(item: CanvasStarter | SavedShapeSet, isBuiltIn: boolean) {
    const { id, name, elements } = item;
    return (
      <article
        key={id}
        aria-label={name}
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <ScenePreview elements={elements} />
        <div className="space-y-3 p-4">
          <div>
            <h3 className="break-words font-semibold">{name}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {'description' in item
                ? item.description
                : `${elements.length.toLocaleString()} elements`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-label={`Copy ${name}`}
              onClick={() => void copyShapes(item)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
            >
              <Copy size={16} aria-hidden="true" /> Copy shapes
            </button>
            <button
              type="button"
              aria-label={`Create canvas from ${name}`}
              disabled={pendingId !== null}
              onClick={() => {
                setError('');
                setStatus('');
                void createCanvas(id, name, elements);
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-secondary disabled:opacity-60"
            >
              <ArrowUpRight size={16} aria-hidden="true" />
              {pendingId === id ? 'Creating…' : 'New canvas'}
            </button>
            <button
              type="button"
              aria-label={`Download ${name}`}
              title="Download .dripl"
              onClick={() =>
                downloadBlob(
                  exportToDripl(elements),
                  `${name.replace(/[^\p{L}\p{N} ._-]/gu, '_')}.dripl`
                )
              }
              className="grid size-11 place-items-center rounded-md hover:bg-secondary"
            >
              <Download size={16} aria-hidden="true" />
            </button>
            {!isBuiltIn && (
              <button
                type="button"
                aria-label={`Remove ${name}`}
                title="Remove from library"
                onClick={() => removeShapes(item)}
                className="grid size-11 place-items-center rounded-md hover:bg-secondary"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <main className="mx-auto max-w-6xl space-y-7 px-4 py-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          aria-label="Search library"
          placeholder="Search library..."
          value={search}
          onChange={event => setSearch(event.target.value)}
          className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm sm:w-56"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".dripl,.json,application/json"
          aria-label="Dripl drawing file"
          className="hidden"
          onChange={event => void handleImport(event)}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-secondary disabled:opacity-60"
        >
          <Upload aria-hidden="true" size={16} />
          {importing ? 'Importing…' : 'Import drawing'}
        </button>
      </div>
      {(error || createError) && (
        <p role="alert" className="rounded-md border border-destructive p-3 text-sm">
          {error || createError}
        </p>
      )}
      {status && (
        <p role="status" className="rounded-md border border-border bg-card p-3 text-sm">
          {status}
        </p>
      )}
      {builtIn.length > 0 && (
        <section aria-labelledby="built-in-shapes">
          <h2 id="built-in-shapes" className="mb-3 text-lg font-semibold">
            Built-in shapes
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {builtIn.map(item => renderCard(item, true))}
          </div>
        </section>
      )}
      {(!query || imported.length > 0) && (
        <section aria-labelledby="saved-shapes">
          <h2 id="saved-shapes" className="mb-3 text-lg font-semibold">
            Your library
          </h2>
          {imported.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {imported.map(item => renderCard(item, false))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              Import a drawing from the editor or{' '}
              <Link href="/templates" className="underline">
                download a starter
              </Link>{' '}
              to add your first item.
            </p>
          )}
        </section>
      )}
      {query && builtIn.length === 0 && imported.length === 0 && (
        <p role="status" className="py-10 text-sm text-muted-foreground">
          No shapes match your search.
        </p>
      )}
    </main>
  );
}
