import { redirect } from 'next/navigation';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import { DashboardFiles, type DashboardInitialFiles } from '@/components/dashboard/DashboardFiles';
import type { FileSummary } from '@/lib/api';

const PAGE_SIZE = 20;

export default async function DashboardPage(): Promise<React.ReactNode> {
  const userId = await readSessionUserId();
  if (!userId) redirect('/login');

  const token = await readSessionBearer();
  if (!token) redirect('/login');

  let initial: DashboardInitialFiles;
  try {
    initial = await serverApiGet<DashboardFilesResponse>(`/files?page=1&limit=${PAGE_SIZE}`, {
      token,
      cache: 'no-store',
    });
  } catch (error) {
    if (serverApiError(error, [401, 403])) redirect('/login');
    throw error;
  }

  return <DashboardFiles initial={initial} />;
}

type DashboardFilesResponse = {
  files: FileSummary[];
  total: number;
  page: number;
  limit: number;
};
