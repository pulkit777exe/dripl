import Link from 'next/link';
import { redirect } from 'next/navigation';
import { logError } from '@dripl/common';
import { serverApiGet, serverApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import { CanvasRoomRoute } from '@/components/canvas/CanvasRoomRoute';

interface CanvasFilePageProps {
  params: Promise<{
    fileId: string;
  }>;
}

type RoomResponse = {
  room: { id: string; slug: string; name: string; isPublic: boolean; content: string };
};

export default async function CanvasFilePage({
  params,
}: CanvasFilePageProps): Promise<React.ReactNode> {
  const { fileId: roomId } = await params;

  const userId = await readSessionUserId();
  if (!userId) {
    redirect(`/login?next=${encodeURIComponent(`/canvas/${roomId}`)}`);
  }

  const token = await readSessionBearer();
  if (!token) {
    redirect(`/login?next=${encodeURIComponent(`/canvas/${roomId}`)}`);
  }

  let room: RoomResponse;
  try {
    room = await serverApiGet<RoomResponse>(`/rooms/${encodeURIComponent(roomId)}`, {
      token,
      cache: 'no-store',
    });
  } catch (error) {
    if (serverApiError(error, [401, 403])) {
      redirect(`/login?next=${encodeURIComponent(`/canvas/${roomId}`)}`);
    }

    logError(
      JSON.stringify({
        level: 'error',
        event: 'canvas_room_lookup_failed',
        roomId,
        status: error instanceof Error && 'status' in error ? error.status : undefined,
      })
    );
    return <RoomUnavailable />;
  }

  return <CanvasRoomRoute roomId={room.room.slug} />;
}

function RoomUnavailable() {
  return (
    <div className="flex h-dvh items-center justify-center bg-[#f5f0e8] p-6">
      <div className="max-w-md rounded-xl border border-[#E4E0D9] bg-[#FAFAF7] p-5">
        <p className="text-[14px] font-medium text-[#1A1917]">
          This collaboration session has ended or doesn&apos;t exist.
        </p>
        <Link
          href="/canvas"
          className="mt-4 inline-block rounded-md bg-[#E8462A] px-4 py-2 text-[13px] text-white"
        >
          Go to canvas
        </Link>
      </div>
    </div>
  );
}
