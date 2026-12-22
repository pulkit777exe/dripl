'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Folder, FolderPlus, Pencil, Trash2, ChevronRight } from 'lucide-react';
import { apiClient, type FolderSummary } from '@/lib/api';
import { DashboardFiles, type DashboardInitialFiles } from './DashboardFiles';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

type FolderAction = { kind: 'create' } | { kind: 'rename' | 'delete'; folder: FolderSummary };

export function collectionHref(folderId?: string | null) {
  return folderId
    ? `/dashboard/collections?folder=${encodeURIComponent(folderId)}`
    : '/dashboard/collections';
}

export function CollectionBrowser({
  folders,
  folderId,
  files,
}: {
  folders: FolderSummary[];
  folderId: string | null;
  files: DashboardInitialFiles | null;
}) {
  const router = useRouter();
  const [action, setAction] = useState<FolderAction | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = folders.find(folder => folder.id === folderId);
  const children = folders.filter(folder => folder.parentId === folderId);
  const ancestors: FolderSummary[] = [];
  const visited = new Set<string>();
  for (
    let parent = current;
    parent && !visited.has(parent.id);
    parent = folders.find(folder => folder.id === parent?.parentId)
  ) {
    ancestors.unshift(parent);
    visited.add(parent.id);
  }

  function openAction(next: FolderAction) {
    setAction(next);
    setName(next.kind === 'rename' ? next.folder.name : '');
    setError('');
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || busy || (action.kind !== 'delete' && !name.trim())) return;
    setBusy(true);
    setError('');
    try {
      if (action.kind === 'create')
        await apiClient.createFolder({ name: name.trim(), parentId: folderId });
      else if (action.kind === 'rename')
        await apiClient.updateFolder(action.folder.id, { name: name.trim() });
      else await apiClient.deleteFolder(action.folder.id);
      setAction(null);
      window.dispatchEvent(new CustomEvent('dripl:files-changed'));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update collection.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-background">
      <section className="border-b border-border bg-card px-4 py-5 sm:px-6 lg:px-8">
        <nav
          aria-label="Collection path"
          className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
        >
          <Link href={collectionHref()} className="hover:text-foreground">
            Collections
          </Link>
          {ancestors.map(folder => (
            <span key={folder.id} className="flex min-w-0 items-center gap-2">
              <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
              <Link
                href={collectionHref(folder.id)}
                aria-current={folder.id === folderId ? 'page' : undefined}
                className="break-all hover:text-foreground"
              >
                {folder.name}
              </Link>
            </span>
          ))}
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-pixel break-words text-2xl sm:text-3xl">
            {current?.name ?? 'Collections'}
          </h1>
          <Button className="min-h-11" onClick={() => openAction({ kind: 'create' })}>
            <FolderPlus aria-hidden="true" />
            New collection
          </Button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {children.map(folder => (
            <article
              key={folder.id}
              className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-background p-3"
            >
              <Link
                href={collectionHref(folder.id)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md hover:text-action-text"
              >
                <Folder className="size-6 shrink-0 text-action-text" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{folder.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {folder.fileCount} {folder.fileCount === 1 ? 'canvas' : 'canvases'}
                  </span>
                </span>
              </Link>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Rename ${folder.name}`}
                onClick={() => openAction({ kind: 'rename', folder })}
              >
                <Pencil />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete ${folder.name}`}
                onClick={() => openAction({ kind: 'delete', folder })}
              >
                <Trash2 />
              </Button>
            </article>
          ))}
        </div>
        {children.length === 0 && (
          <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            {current ? 'No subcollections yet.' : 'Create a collection to organize your canvases.'}
          </p>
        )}
      </section>
      {current && files && (
        <DashboardFiles key={current.id} initial={files} folderId={current.id} />
      )}
      <Dialog
        open={action !== null}
        onOpenChange={open => {
          if (!open && !busy) setAction(null);
        }}
      >
        <DialogContent
          className="max-w-[calc(100%-2rem)] rounded-2xl bg-card sm:max-w-md"
          onEscapeKeyDown={event => {
            if (busy) event.preventDefault();
          }}
          onInteractOutside={event => {
            if (busy) event.preventDefault();
          }}
        >
          <DialogTitle className="font-pixel">
            {action?.kind === 'delete'
              ? 'Delete collection'
              : action?.kind === 'rename'
                ? 'Rename collection'
                : 'New collection'}
          </DialogTitle>
          <DialogDescription>
            {action?.kind === 'delete'
              ? `Delete ${action.folder.name} and all canvases and subcollections inside it. This cannot be undone.`
              : 'Choose a name for this collection.'}
          </DialogDescription>
          <form onSubmit={submit} className="space-y-4">
            {action?.kind !== 'delete' && (
              <label className="block text-sm font-medium">
                Collection name
                <input
                  value={name}
                  onChange={event => setName(event.target.value)}
                  maxLength={200}
                  required
                  autoFocus
                  className="mt-2 block h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:text-sm"
                />
              </label>
            )}
            {error && (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setAction(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={action?.kind === 'delete' ? 'destructive' : 'default'}
                disabled={busy || (action?.kind !== 'delete' && !name.trim())}
              >
                {busy
                  ? 'Working…'
                  : action?.kind === 'delete'
                    ? 'Delete'
                    : action?.kind === 'rename'
                      ? 'Save name'
                      : 'Create'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
