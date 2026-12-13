import Link from 'next/link';
import { redirect } from 'next/navigation';
import { logError } from '@dripl/common';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import { FileCanvasRoute } from '@/components/canvas/FileCanvasRoute';
import { readFileScene } from '@/lib/file-scene';
import type { FileDetails } from '@/lib/api';

export default async function FilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<React.ReactNode> {
  const { id: fileId } = await params;

  const userId = await readSessionUserId();
  if (!userId) {
    redirect(`/login?next=${encodeURIComponent(`/file/${fileId}`)}`);
  }

  const token = await readSessionBearer();
  if (!token) {
    redirect(`/login?next=${encodeURIComponent(`/file/${fileId}`)}`);
  }

  let file: FileDetails;
  try {
    const response = await serverApiGet<{ file: FileDetails }>(
      `/files/${encodeURIComponent(fileId)}`,
      { token, cache: 'no-store' }
    );
    file = response.file;
  } catch (error) {
    if (serverApiError(error, [401, 403])) {
      redirect(`/login?next=${encodeURIComponent(`/file/${fileId}`)}`);
    }

    const status = serverApiError(error, [404]) ? 404 : undefined;
    logError(
      JSON.stringify({
        level: 'error',
        event: 'file_load_failed',
        fileId,
        status: status ?? (error instanceof Error ? error.message : 'unknown'),
      })
    );
    return <FileUnavailable />;
  }

  const { elements, appState } = readFileScene(file.content, file.appState);
  return (
    <FileCanvasRoute
      fileId={file.id}
      fileName={file.name}
      updatedAt={file.updatedAt}
      initialData={{ elements: elements ?? [], appState }}
    />
  );
}

function FileUnavailable() {
  return (
    <div className="flex h-dvh items-center justify-center bg-[#f5f0e8] p-6">
      <div className="max-w-md rounded-xl border border-[#E4E0D9] bg-[#FAFAF7] p-5">
        <p className="text-[14px] font-medium text-[#1A1917]">This canvas could not be loaded.</p>
        <Link
          href="/dashboard"
          className="mt-4 inline-block rounded-md bg-[#E8462A] px-4 py-2 text-[13px] text-white"
        >
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
