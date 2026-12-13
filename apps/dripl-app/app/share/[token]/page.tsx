import { serverApiGet, ServerApiError } from '@/lib/server/api';
import { SharedCanvasRoute } from '@/components/canvas/SharedCanvasRoute';
import { notFound } from 'next/navigation';
import type { SharedFileResponse } from '@/lib/api';

interface SharePageProps {
  params: Promise<{
    token: string;
  }>;
}

export default async function SharedCanvasPage({
  params,
}: SharePageProps): Promise<React.ReactNode> {
  const { token } = await params;

  let share: SharedFileResponse;
  try {
    share = await serverApiGet<SharedFileResponse>(`/share/${encodeURIComponent(token)}`, {
      token: null,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof ServerApiError && (error.status === 404 || error.status === 410)) {
      notFound();
    }
    throw error;
  }

  return <SharedCanvasRoute key={token} token={token} share={share} />;
}
