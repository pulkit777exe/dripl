'use client';

import { useEffect, useState } from 'react';
import { apiClient, type FileSummary, type FolderSummary } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

function folderLabel(folder: FolderSummary, folders: ReadonlyMap<string, FolderSummary>): string {
  const parts = [folder.name];
  const seen = new Set([folder.id]);
  let parent = folder.parentId;
  while (parent && !seen.has(parent)) {
    const next = folders.get(parent);
    if (!next) break;
    parts.unshift(next.name);
    seen.add(parent);
    parent = next.parentId;
  }
  return parts.join(' / ');
}

export function MoveCanvasDialog({
  file,
  onClose,
  onMoved,
}: {
  file: FileSummary;
  onClose: () => void;
  onMoved: (folderId: string | null) => void;
}) {
  const [folders, setFolders] = useState<FolderSummary[] | null>(null);
  const [destination, setDestination] = useState(file.folderId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void apiClient.listFolders().then(
      ({ folders }) => {
        if (active) setFolders(folders);
      },
      err => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load collections.');
      }
    );
    return () => {
      active = false;
    };
  }, []);

  async function move(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!folders || busy || destination === (file.folderId ?? '')) return;
    setBusy(true);
    setError('');
    try {
      const folderId = destination || null;
      await apiClient.updateFile(file.id, { folderId });
      onMoved(folderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not move canvas.');
    } finally {
      setBusy(false);
    }
  }

  const byId = new Map(folders?.map(folder => [folder.id, folder]));
  const choices = (folders ?? [])
    .map(folder => ({ id: folder.id, label: folderLabel(folder, byId) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !busy) onClose();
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
        <DialogTitle className="font-pixel">Move canvas</DialogTitle>
        <DialogDescription>Choose a collection for {file.name}.</DialogDescription>
        <form onSubmit={move} className="space-y-4">
          <label className="block text-sm font-medium">
            Destination
            <select
              value={destination}
              onChange={event => setDestination(event.target.value)}
              disabled={!folders || busy}
              className="mt-2 block min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base sm:text-sm"
            >
              <option value="">All files (no collection)</option>
              {choices.map(choice => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          {!folders && !error && (
            <p role="status" className="text-sm text-muted-foreground">
              Loading collections…
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!folders || busy || destination === (file.folderId ?? '')}
            >
              {busy ? 'Moving…' : 'Move canvas'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
