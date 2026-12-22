import Link from 'next/link';
import { redirect } from 'next/navigation';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer } from '@/lib/server/session';
import { SharedMemberCanvas } from '@/components/canvas/SharedMemberCanvas';

export default async function SharedFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = await readSessionBearer();
  const loginPath = `/login?next=${encodeURIComponent(`/file/${id}/shared`)}`;
  if (!token) redirect(loginPath);
  let file: { id: string; name: string };
  try {
    ({ file } = await serverApiGet<{ file: typeof file }>(
      `/files/${encodeURIComponent(id)}/shared`,
      {
        token,
        cache: 'no-store',
      }
    ));
  } catch (error) {
    if (serverApiError(error, [401])) redirect(loginPath);
    if (!serverApiError(error, [403, 404])) throw error;
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-foreground">
        <h1 className="font-pixel text-xl">This shared canvas is unavailable.</h1>
        <Link className="underline" href="/dashboard/folders">
          Back to shared canvases
        </Link>
      </main>
    );
  }
  return <SharedMemberCanvas file={file} />;
}
