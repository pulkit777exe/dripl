import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowUpRight, Users } from 'lucide-react';
import { RoomSummarySchema, type RoomSummary } from '@dripl/common';
import { serverApiError, serverApiGet } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import { Button } from '@/components/ui/button';
import { NewRoomForm } from './NewRoomForm';

export const metadata: Metadata = { title: 'Collaboration rooms · Dripl' };

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const loginUrl = '/login?next=%2Fteams';

export default async function RoomsPage() {
  const userId = await readSessionUserId();
  if (!userId) redirect(loginUrl);

  const token = await readSessionBearer();
  if (!token) redirect(loginUrl);

  let rooms: RoomSummary[] | null;
  try {
    const response = await serverApiGet<{ rooms?: unknown }>('/rooms', {
      token,
      cache: 'no-store',
    });
    const parsed = RoomSummarySchema.array().safeParse(response?.rooms);
    rooms = parsed.success ? parsed.data : null;
  } catch (error) {
    if (serverApiError(error, [401])) redirect(loginUrl);
    rooms = null;
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-16 pt-8 sm:px-8 sm:pt-12">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Collaboration rooms</h1>
        <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">
          Create a canvas room or return to a room you own or belong to.
        </p>
      </header>

      <NewRoomForm />

      <section aria-labelledby="room-list-title" className="mt-8">
        <h2 id="room-list-title" className="text-lg font-semibold">
          Your rooms
        </h2>
        {rooms === null ? (
          <div className="mt-3 rounded-xl border border-border bg-card p-5">
            <p role="alert" className="text-sm">
              Rooms could not be loaded.
            </p>
            <form action="/teams" method="get" className="mt-3">
              <Button variant="outline" type="submit" className="min-h-11">
                Retry
              </Button>
            </form>
          </div>
        ) : rooms.length === 0 ? (
          <p className="mt-3 rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            You don’t have any rooms yet. Create one above to get started.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card">
            {rooms.map(room => {
              const updated = new Date(room.updatedAt);
              const role = room.ownerId === userId ? 'Owner' : room.ownerId ? 'Member' : null;
              return (
                <li key={room.id} className="first:rounded-t-xl last:rounded-b-xl">
                  <Link
                    href={`/canvas/${encodeURIComponent(room.slug)}`}
                    className="group flex min-h-18 items-center gap-3 rounded-[inherit] px-4 py-2.5 hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:gap-4 sm:px-5"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                      <Users className="size-[18px]" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {room.name || 'Untitled room'}
                      </span>
                      {!Number.isNaN(updated.getTime()) && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          Updated{' '}
                          <time dateTime={updated.toISOString()}>{dateFormat.format(updated)}</time>
                        </span>
                      )}
                    </span>
                    {role && <span className="text-xs text-muted-foreground">{role}</span>}
                    <ArrowUpRight
                      className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
