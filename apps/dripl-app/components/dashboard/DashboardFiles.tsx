'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { FileBrowser } from '@/components/dashboard/FileBrowser';
import { MoveCanvasDialog } from './MoveCanvasDialog';
import { apiClient, type FileSummary } from '@/lib/api';

const PAGE_SIZE = 20;

export type DashboardInitialFiles = {
  files: FileSummary[];
  total: number;
  page: number;
  limit: number;
};

type DashboardFilesProps = {
  initial: DashboardInitialFiles;
  folderId?: string;
};

export function DashboardFiles({ initial, folderId }: DashboardFilesProps) {
  const router = useRouter();
  const [files, setFiles] = useState<FileSummary[]>(initial.files);
  const [search, setSearch] = useState('');
  const [total, setTotal] = useState(initial.total);
  const [page, setPage] = useState(initial.page);
  const [actionError, setActionError] = useState<string | null>(null);
  const [failedQuery, setFailedQuery] = useState<{ search: string; page: number } | null>(null);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [appliedSearch, setAppliedSearch] = useState('');
  const [isCreatingCanvas, setIsCreatingCanvas] = useState(false);
  const [moveFile, setMoveFile] = useState<FileSummary | null>(null);
  const createInFlightRef = useRef(false);
  const requestVersion = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const loadData = useCallback(
    async (searchValue: string, pageNum: number) => {
      const version = ++requestVersion.current;
      setIsLoadingFiles(true);
      setFailedQuery(null);
      try {
        const filesResponse = await apiClient.listFiles({
          search: searchValue || undefined,
          page: pageNum,
          limit: PAGE_SIZE,
          ...(folderId ? { folderId } : {}),
        });
        if (version !== requestVersion.current) return;
        setFiles(filesResponse.files);
        setTotal(filesResponse.total);
        setPage(filesResponse.page);
        setAppliedSearch(searchValue);
      } catch {
        if (version === requestVersion.current) {
          setFailedQuery({ search: searchValue, page: pageNum });
        }
      } finally {
        if (version === requestVersion.current) setIsLoadingFiles(false);
      }
    },
    [folderId]
  );

  useEffect(() => {
    return () => {
      clearTimeout(searchTimer.current);
      requestVersion.current += 1;
    };
  }, []);

  const handleSearch = (value: string) => {
    setSearch(value);
    setIsLoadingFiles(true);
    setFailedQuery(null);
    requestVersion.current += 1;
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void loadData(value.trim(), 1), 250);
  };

  const handlePageChange = useCallback(
    (newPage: number) => {
      void loadData(appliedSearch, newPage);
    },
    [appliedSearch, loadData]
  );

  const handleCreateFile = useCallback(async () => {
    if (createInFlightRef.current) return;
    createInFlightRef.current = true;
    setIsCreatingCanvas(true);
    setActionError(null);
    try {
      const file = await apiClient.createFile({
        name: 'Untitled canvas',
        ...(folderId ? { folderId } : {}),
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
  }, [router, folderId]);

  const handleOpenLocalCanvas = useCallback(() => {
    router.push('/canvas');
  }, [router]);

  const handleDeleteFile = useCallback(async (id: string) => {
    setActionError(null);
    try {
      await apiClient.deleteFile(id);
      setFiles(prev => prev.filter(file => file.id !== id));
      setTotal(prev => Math.max(0, prev - 1));
      window.dispatchEvent(new CustomEvent('dripl:files-changed'));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to delete canvas');
    }
  }, []);

  const handleRenameFile = useCallback(async (id: string, name: string) => {
    setActionError(null);
    try {
      await apiClient.updateFile(id, { name });
      setFiles(prev => prev.map(file => (file.id === id ? { ...file, name } : file)));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Failed to rename canvas');
    }
  }, []);

  const fileItems = useMemo(
    () =>
      files.map(file => ({
        id: file.id,
        name: file.name,
        updatedAt: file.updatedAt,
        createdAt: file.createdAt,
        preview: file.preview,
      })),
    [files]
  );

  return (
    <div className="flex h-full w-full bg-(--color-background)">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-col justify-between gap-4 border-b border-(--color-border) bg-(--color-card) px-4 py-5 sm:flex-row sm:items-center sm:px-6">
          <h1 className="font-pixel text-2xl sm:text-3xl text-(--color-foreground)">Your Files</h1>
          <div className="relative w-full sm:max-w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-(--color-muted-foreground)"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search files"
              value={search}
              onChange={event => handleSearch(event.target.value)}
              placeholder="Search files..."
              className="h-11 w-full rounded-xl border border-(--color-border) bg-(--color-background) pr-3 pl-9 text-base text-(--color-foreground) outline-none placeholder:text-(--color-muted-foreground) focus:border-(--color-ring) focus:ring-2 focus:ring-(--color-ring)/25 sm:text-sm"
            />
          </div>
        </header>
        {(actionError || failedQuery) && (
          <div
            role="alert"
            className="mx-4 mt-4 rounded-md border border-error-border bg-error-bg px-3 py-2 text-[13px] text-error sm:mx-6"
          >
            {actionError && <p>{actionError}</p>}
            {failedQuery && (
              <>
                <p>Could not load files. Try again.</p>
                <button
                  type="button"
                  className="mt-1 underline"
                  onClick={() => void loadData(failedQuery.search, failedQuery.page)}
                >
                  Retry loading files
                </button>
              </>
            )}
          </div>
        )}
        <FileBrowser
          files={fileItems}
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          search={appliedSearch}
          isLoading={isLoadingFiles}
          onPageChange={handlePageChange}
          onStartNewCanvas={handleCreateFile}
          isCreatingCanvas={isCreatingCanvas}
          onOpenLocalCanvas={handleOpenLocalCanvas}
          onDeleteFile={handleDeleteFile}
          onRenameFile={handleRenameFile}
          onMoveFile={id => setMoveFile(files.find(file => file.id === id) ?? null)}
        />
        {moveFile && (
          <MoveCanvasDialog
            file={moveFile}
            onClose={() => setMoveFile(null)}
            onMoved={nextFolder => {
              setMoveFile(null);
              if (folderId && nextFolder !== folderId) {
                setFiles(previous => previous.filter(file => file.id !== moveFile.id));
                setTotal(previous => Math.max(0, previous - 1));
              } else {
                setFiles(previous =>
                  previous.map(file =>
                    file.id === moveFile.id ? { ...file, folderId: nextFolder } : file
                  )
                );
              }
              window.dispatchEvent(new CustomEvent('dripl:files-changed'));
            }}
          />
        )}
      </div>
    </div>
  );
}
