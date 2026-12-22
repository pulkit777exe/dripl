'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileBrowser } from '@/components/dashboard/FileBrowser';
import { useAuth } from '@/app/context/AuthContext';
import { apiClient, type SharedFileSummary } from '@/lib/api';

const PAGE_SIZE = 20;

export type SharedFilesInitialData = {
  files: SharedFileSummary[];
  total: number;
  page: number;
  limit: number;
};

export function SharedFiles({ initial }: { initial: SharedFilesInitialData }) {
  const router = useRouter();
  const { user } = useAuth();
  const [files, setFiles] = useState<SharedFileSummary[]>(initial.files);
  const [search, setSearch] = useState('');
  const [total, setTotal] = useState(initial.total);
  const [page, setPage] = useState(initial.page);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isCreatingCanvas, setIsCreatingCanvas] = useState(false);
  const createInFlightRef = useRef(false);
  const seededRef = useRef(false);
  const requestRef = useRef(0);

  const loadData = useCallback(async (searchValue: string, pageNum: number) => {
    const request = ++requestRef.current;
    try {
      const response = await apiClient.listSharedFiles({
        search: searchValue || undefined,
        page: pageNum,
        limit: PAGE_SIZE,
      });
      if (request !== requestRef.current) return;
      setFiles(response.files);
      setTotal(response.total);
      setPage(response.page);
    } catch (error) {
      if (request === requestRef.current)
        setActionError(error instanceof Error ? error.message : 'Failed to load shared canvases');
    }
  }, []);

  useEffect(() => {
    if (!seededRef.current) {
      seededRef.current = true;
      return;
    }
    setActionError(null);
    requestRef.current += 1;
    const timeout = window.setTimeout(() => {
      void loadData(search.trim(), 1);
    }, 250);
    return () => {
      window.clearTimeout(timeout);
      requestRef.current += 1;
    };
  }, [loadData, search]);

  const handlePageChange = useCallback(
    (newPage: number) => {
      void loadData(search.trim(), newPage);
    },
    [loadData, search]
  );

  const handleOpenLocalCanvas = useCallback(() => {
    router.push('/canvas');
  }, [router]);

  const handleCreateFile = useCallback(async () => {
    if (createInFlightRef.current) return;
    createInFlightRef.current = true;
    setIsCreatingCanvas(true);
    setActionError(null);
    try {
      const file = await apiClient.createFile({
        name: 'Untitled canvas',
        content: [],
      });
      window.dispatchEvent(new CustomEvent('dripl:files-changed'));
      router.push(`/file/${file.id}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create canvas';
      setActionError(message);
    } finally {
      createInFlightRef.current = false;
      setIsCreatingCanvas(false);
    }
  }, [router]);

  const ownedFileIds = useMemo(() => {
    const owned = new Set<string>();
    for (const file of files) {
      if (file.userId && file.userId === user?.id) {
        owned.add(file.id);
      }
    }
    return owned;
  }, [files, user?.id]);

  const handleDeleteFile = useCallback(
    async (id: string) => {
      if (!ownedFileIds.has(id)) {
        setActionError('Only the owner can delete a shared canvas.');
        return;
      }
      setActionError(null);
      try {
        await apiClient.deleteFile(id);
        setFiles(prev => prev.filter(file => file.id !== id));
        setTotal(prev => Math.max(0, prev - 1));
        window.dispatchEvent(new CustomEvent('dripl:files-changed'));
      } catch (error) {
        setActionError(error instanceof Error ? error.message : 'Failed to delete canvas');
      }
    },
    [ownedFileIds]
  );

  const handleRenameFile = useCallback(
    async (id: string, name: string) => {
      if (!ownedFileIds.has(id)) {
        setActionError('Only the owner can rename a shared canvas.');
        return;
      }
      setActionError(null);
      try {
        await apiClient.updateFile(id, { name });
        setFiles(prev => prev.map(file => (file.id === id ? { ...file, name } : file)));
      } catch (error) {
        setActionError(error instanceof Error ? error.message : 'Failed to rename canvas');
      }
    },
    [ownedFileIds]
  );

  const fileItems = useMemo(
    () =>
      files.map(file => ({
        id: file.id,
        name: file.name,
        updatedAt: file.updatedAt,
        createdAt: file.createdAt,
        preview: file.preview,
        canManage: ownedFileIds.has(file.id),
        href: ownedFileIds.has(file.id) ? undefined : `/file/${file.id}/shared`,
      })),
    [files, ownedFileIds]
  );

  return (
    <div className="flex h-full w-full bg-background">
      <div className="flex-1 flex flex-col min-w-0">
        <header className="flex flex-col justify-between gap-4 border-b border-border bg-card px-4 py-5 sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <h1 className="font-pixel text-2xl sm:text-3xl text-foreground">Shared with You</h1>
          </div>
          <div className="flex items-center gap-3">
            <div className="relative">
              <input
                value={search}
                onChange={event => setSearch(event.target.value)}
                placeholder="Search shared files..."
                className="h-11 w-full rounded-xl sm:w-64 border border-border bg-card px-3 py-1.5 pl-8 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-ring transition-colors"
              />
              <svg
                className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
            </div>
          </div>
        </header>
        {actionError && (
          <div className="mx-4 mt-4 sm:mx-6 rounded-md border border-error-border bg-error-bg px-3 py-2 text-[13px] text-error">
            {actionError}
          </div>
        )}
        <FileBrowser
          files={fileItems}
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={handlePageChange}
          onStartNewCanvas={handleCreateFile}
          isCreatingCanvas={isCreatingCanvas}
          onOpenLocalCanvas={handleOpenLocalCanvas}
          onDeleteFile={handleDeleteFile}
          onRenameFile={handleRenameFile}
        />
      </div>
    </div>
  );
}
