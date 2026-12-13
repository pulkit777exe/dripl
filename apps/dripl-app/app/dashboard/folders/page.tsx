import { redirect } from 'next/navigation';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import { SharedFiles, type SharedFilesInitialData } from '@/components/dashboard/SharedFiles';
import type { SharedFileSummary } from '@/lib/api';

const PAGE_SIZE = 20;

export default async function CollectionsPage(): Promise<React.ReactNode> {
  const userId = await readSessionUserId();
  if (!userId) redirect('/login');

  const token = await readSessionBearer();
  if (!token) redirect('/login');

  let initial: SharedFilesInitialData;
  try {
    initial = await serverApiGet<SharedFilesResponse>(`/files/shared?page=1&limit=${PAGE_SIZE}`, {
      token,
      cache: 'no-store',
    });
  } catch (error) {
    if (serverApiError(error, [401, 403])) redirect('/login');
    throw error;
  }

  return <SharedFiles initial={initial} />;
}

type SharedFilesResponse = {
  files: SharedFileSummary[];
  total: number;
  page: number;
  limit: number;
};
