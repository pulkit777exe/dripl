'use client';

import { useState, useRef } from 'react';
import {
  File,
  FolderInput,
  MoreHorizontal,
  Plus,
  Grid3X3,
  List,
  Trash2,
  Pencil,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { EmptyFilesState } from '@/components/ui/EmptyState';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

type FileItem = {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
  preview?: string | null;
  href?: string;
  canManage?: boolean;
};

interface FileBrowserProps {
  files: FileItem[];
  total?: number;
  page?: number;
  pageSize?: number;
  search?: string;
  isLoading?: boolean;
  onPageChange?: (page: number) => void;
  onStartNewCanvas?: () => void;
  isCreatingCanvas?: boolean;
  onOpenLocalCanvas?: () => void;
  onDeleteFile?: (id: string) => void;
  onRenameFile?: (id: string, name: string) => void;
  onMoveFile?: (id: string) => void;
}

export function FileBrowser({
  files,
  total = 0,
  page = 1,
  pageSize = 20,
  search,
  isLoading = false,
  onPageChange,
  onStartNewCanvas,
  isCreatingCanvas,
  onOpenLocalCanvas,
  onDeleteFile,
  onRenameFile,
  onMoveFile,
}: FileBrowserProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const menuFocusTransferRef = useRef<string | null>(null);
  const newButtonRef = useRef<HTMLButtonElement>(null);

  const startRename = (file: FileItem) => {
    setEditingId(file.id);
    setEditName(file.name);
  };

  const commitRename = () => {
    if (editingId && editName.trim()) {
      onRenameFile?.(editingId, editName.trim());
    }
    setEditingId(null);
    setEditName('');
  };

  const confirmDelete = () => {
    if (deleteConfirmId) onDeleteFile?.(deleteConfirmId);
    setDeleteConfirmId(null);
  };

  const restoreActionFocus = () => {
    const target = menuTriggerRef.current;
    if (target?.isConnected) target.focus();
    else newButtonRef.current?.focus();
  };

  const renderFileName = (file: FileItem) =>
    editingId === file.id ? (
      <input
        aria-label={`Rename ${file.name}`}
        value={editName}
        onChange={event => setEditName(event.target.value)}
        onBlur={commitRename}
        onKeyDown={event => {
          if (event.key === 'Enter') commitRename();
          if (event.key === 'Escape') setEditingId(null);
        }}
        className="pointer-events-auto relative z-10 w-full min-w-0 rounded-md border border-border bg-card px-2 py-1 text-sm text-foreground"
        autoFocus
      />
    ) : (
      <span className="block truncate font-medium text-foreground">{file.name}</span>
    );

  const renderFileActions = (file: FileItem) => {
    if (file.canManage === false || (!onRenameFile && !onDeleteFile && !onMoveFile)) return null;
    return (
      <DropdownMenu
        modal={false}
        open={openMenuId === file.id}
        onOpenChange={open =>
          setOpenMenuId(previous => (open ? file.id : previous === file.id ? null : previous))
        }
      >
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${file.name}`}
            data-file-action-id={file.id}
            onFocus={event => {
              menuTriggerRef.current = event.currentTarget;
            }}
            className="pointer-events-auto relative z-10 inline-grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-muted-foreground shadow-sm transition-colors hover:bg-secondary hover:text-foreground"
          >
            <MoreHorizontal className="size-5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-36 rounded-xl border-border p-1.5 data-[state=closed]:animate-none"
          onInteractOutside={event => {
            const target = event.detail.originalEvent.target;
            if (
              target instanceof Element &&
              target.closest('[data-file-action-id]')?.getAttribute('data-file-action-id') ===
                file.id
            ) {
              event.preventDefault();
            }
          }}
          onCloseAutoFocus={event => {
            if (menuFocusTransferRef.current === file.id) {
              event.preventDefault();
              menuFocusTransferRef.current = null;
            }
          }}
        >
          {onRenameFile && (
            <DropdownMenuItem
              onSelect={() => {
                menuFocusTransferRef.current = file.id;
                startRename(file);
              }}
            >
              <Pencil aria-hidden="true" />
              Rename
            </DropdownMenuItem>
          )}
          {onMoveFile && (
            <DropdownMenuItem
              onSelect={() => {
                menuFocusTransferRef.current = file.id;
                onMoveFile(file.id);
              }}
            >
              <FolderInput aria-hidden="true" />
              Move to collection
            </DropdownMenuItem>
          )}
          {onDeleteFile && (
            <DropdownMenuItem
              className="text-error focus:text-error"
              onSelect={() => {
                menuFocusTransferRef.current = file.id;
                setDeleteConfirmId(file.id);
              }}
            >
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  return (
    <div className="flex-1 overflow-auto bg-background p-4 sm:p-6 lg:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <h2 className="font-pixel text-xl">All Files</h2>
          <span className="text-sm text-muted-foreground">({total || files.length})</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-xl border border-border bg-card p-0.5">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => setViewMode('grid')}
              className="grid size-10 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
            >
              <Grid3X3 className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => setViewMode('list')}
              className="grid size-10 place-items-center rounded-lg text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
            >
              <List className="size-4" aria-hidden="true" />
            </button>
          </div>

          <button
            ref={newButtonRef}
            type="button"
            aria-label="New canvas"
            onClick={onStartNewCanvas}
            disabled={isCreatingCanvas}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-action px-4 text-sm font-semibold text-white transition-colors hover:bg-action-hover disabled:cursor-wait disabled:opacity-60"
          >
            <Plus className="size-4" aria-hidden="true" />
            {isCreatingCanvas ? 'Creating…' : 'New Canvas'}
          </button>

          <button
            type="button"
            aria-label="Open local canvas"
            onClick={onOpenLocalCanvas}
            className="inline-flex min-h-11 items-center rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Local Canvas
          </button>
        </div>
      </div>

      {isLoading && (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          Loading files…
        </p>
      )}

      {files.length === 0 && search ? (
        <p className="rounded-2xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          No canvases match “{search}”. Try a different search.
        </p>
      ) : files.length === 0 ? (
        <EmptyFilesState onCreateCanvas={onStartNewCanvas} isCreating={isCreatingCanvas} />
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {files.map(file => (
            <article
              key={file.id}
              className="group relative min-w-0 rounded-2xl border border-border bg-card transition-shadow hover:shadow-md"
            >
              <Link
                href={file.href ?? `/file/${file.id}`}
                aria-label={file.name}
                className="absolute inset-0 rounded-2xl"
              />
              <div className="pointer-events-none relative aspect-[1.5] overflow-hidden rounded-t-2xl bg-secondary/60">
                {file.preview ? (
                  <Image
                    src={file.preview}
                    alt=""
                    fill
                    sizes="(max-width: 640px) 50vw, 33vw"
                    unoptimized
                    className="object-cover"
                  />
                ) : (
                  <div className="grid h-full place-items-center">
                    <File className="size-10 text-muted-foreground/60" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="pointer-events-none relative min-w-0 px-4 pt-3.5 pb-4 text-sm">
                {renderFileName(file)}
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDistanceToNow(new Date(file.updatedAt), { addSuffix: true })}
                </p>
              </div>
              <div className="absolute top-2 right-2">{renderFileActions(file)}</div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-card">
          <div className="grid grid-cols-[minmax(0,1fr)_7rem_2.5rem] gap-3 rounded-t-2xl border-b border-border bg-secondary/60 px-4 py-3 text-xs font-medium text-muted-foreground lg:grid-cols-[minmax(0,1fr)_8rem_8rem_2.5rem]">
            <div>Name</div>
            <div className="hidden lg:block">Created</div>
            <div className="text-right">Modified</div>
            <div></div>
          </div>
          <div className="divide-y divide-border">
            {files.map(file => (
              <article
                key={file.id}
                className="group relative grid min-w-0 grid-cols-[minmax(0,1fr)_7rem_2.5rem] items-center gap-3 px-4 py-3 transition-colors hover:bg-secondary/40 lg:grid-cols-[minmax(0,1fr)_8rem_8rem_2.5rem]"
              >
                <Link
                  href={file.href ?? `/file/${file.id}`}
                  aria-label={file.name}
                  className="absolute inset-0 rounded-[inherit]"
                />
                <div className="pointer-events-none relative flex min-w-0 items-center gap-3 text-sm">
                  <div className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-secondary">
                    {file.preview ? (
                      <Image
                        src={file.preview}
                        alt=""
                        fill
                        sizes="40px"
                        unoptimized
                        className="object-cover"
                      />
                    ) : (
                      <File className="size-4 text-muted-foreground" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">{renderFileName(file)}</div>
                </div>
                <div className="pointer-events-none relative hidden text-xs text-muted-foreground lg:block">
                  {formatDistanceToNow(new Date(file.createdAt), { addSuffix: true })}
                </div>
                <div className="pointer-events-none relative text-right text-xs text-muted-foreground">
                  {formatDistanceToNow(new Date(file.updatedAt), { addSuffix: true })}
                </div>
                <div className="flex justify-end">{renderFileActions(file)}</div>
              </article>
            ))}
          </div>
        </div>
      )}

      {total > pageSize && (
        <div className="mt-6 flex items-center justify-center gap-2">
          <button
            onClick={() => onPageChange?.(page - 1)}
            type="button"
            aria-label="Previous page"
            disabled={isLoading || page <= 1}
            className="grid size-11 place-items-center rounded-xl border border-border bg-card transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <span className="px-2 text-sm text-muted-foreground">
            Page {page} of {Math.ceil(total / pageSize)}
          </span>
          <button
            onClick={() => onPageChange?.(page + 1)}
            type="button"
            aria-label="Next page"
            disabled={isLoading || page >= Math.ceil(total / pageSize)}
            className="grid size-11 place-items-center rounded-xl border border-border bg-card transition-colors hover:bg-secondary disabled:opacity-50"
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      <Dialog
        open={deleteConfirmId !== null}
        onOpenChange={open => {
          if (!open) setDeleteConfirmId(null);
        }}
      >
        <DialogContent
          className="w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-card"
          onCloseAutoFocus={event => {
            event.preventDefault();
            restoreActionFocus();
          }}
        >
          <div className="grid size-11 place-items-center rounded-xl bg-error-bg text-error">
            <AlertTriangle className="size-5" aria-hidden="true" />
          </div>
          <DialogTitle>Delete Canvas</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete this canvas? This will permanently remove the file and
            all its content.
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => setDeleteConfirmId(null)}
              className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-medium hover:bg-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={confirmDelete}
              className="min-h-11 rounded-xl bg-action px-4 text-sm font-semibold text-white hover:bg-action-hover"
            >
              Delete
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
