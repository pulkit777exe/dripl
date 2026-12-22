import { redirect } from 'next/navigation';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer } from '@/lib/server/session';
import { CollectionBrowser } from '@/components/dashboard/CollectionBrowser';
import type { DashboardInitialFiles } from '@/components/dashboard/DashboardFiles';
import type { FolderSummary } from '@/lib/api';

const PAGE_SIZE = 20;

export default async function CollectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ folder?: string }>;
}) {
  const token = await readSessionBearer();
  if (!token) redirect('/login');
  const { folder: requestedFolder } = await searchParams;
  let folders: FolderSummary[];
  let folderId: string | null;
  let files: DashboardInitialFiles | null;
  try {
    ({ folders } = await serverApiGet<{ folders: FolderSummary[] }>('/folders', {
      token,
      cache: 'no-store',
    }));
    const folder = folders.find(item => item.id === requestedFolder);
    if (requestedFolder && !folder) redirect('/dashboard/collections');
    folderId = folder?.id ?? null;
    files = folder
      ? await serverApiGet<DashboardInitialFiles>(
          `/files?folderId=${encodeURIComponent(folder.id)}&page=1&limit=${PAGE_SIZE}`,
          { token, cache: 'no-store' }
        )
      : null;
  } catch (error) {
    if (serverApiError(error, [401, 403])) redirect('/login');
    throw error;
  }
  return <CollectionBrowser folders={folders} folderId={folderId} files={files} />;
}
