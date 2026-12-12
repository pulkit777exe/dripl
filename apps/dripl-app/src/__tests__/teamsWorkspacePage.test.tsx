import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RoomsPage from '@/app/teams/page';
import TeamWorkspacePage from '@/app/teams/[teamSlug]/page';
import { NewRoomForm } from '@/app/teams/NewRoomForm';
import { ServerApiError, serverApiGet } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';

const push = vi.hoisted(() => vi.fn());
const fetchMock = vi.fn<typeof fetch>();

vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
  useRouter: () => ({ push }),
}));
vi.mock('@/lib/server/session', () => ({ readSessionBearer: vi.fn(), readSessionUserId: vi.fn() }));
vi.mock('@/lib/server/api', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/server/api')>()),
  serverApiGet: vi.fn(),
}));

function room(name: string, slug: string, ownerId?: string) {
  return {
    id: slug,
    slug,
    name,
    ownerId,
    isPublic: false,
    createdAt: '2026-01-03T09:00:00.000Z',
    updatedAt: '2026-01-04T09:00:00.000Z',
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(readSessionUserId).mockResolvedValue('user-1');
  vi.mocked(readSessionBearer).mockResolvedValue('browser-session');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Collaboration rooms', () => {
  it('opens a user-specific room list and links using the room slug', async () => {
    vi.mocked(serverApiGet).mockResolvedValue({
      rooms: [
        room('Design review', 'design-review', 'user-1'),
        room('Research', 'research', 'user-2'),
      ],
    });

    render(await RoomsPage());

    expect(serverApiGet).toHaveBeenCalledWith('/rooms', {
      token: 'browser-session',
      cache: 'no-store',
    });
    const mine = screen.getByRole('link', { name: /design review/i });
    const shared = screen.getByRole('link', { name: /research/i });
    expect(mine).toHaveAttribute('href', '/canvas/design-review');
    expect(within(mine).getByText('Owner')).toBeInTheDocument();
    expect(shared).toHaveAttribute('href', '/canvas/research');
    expect(within(shared).getByText('Member')).toBeInTheDocument();
    expect(screen.queryByText('browser-session')).not.toBeInTheDocument();
  });

  it('shows an empty state when the API confirms there are no rooms', async () => {
    vi.mocked(serverApiGet).mockResolvedValue({ rooms: [] });
    render(await RoomsPage());
    expect(screen.getByText(/don’t have any rooms yet/i)).toBeInTheDocument();
  });

  it.each([null, { rooms: [{}] }])(
    'shows a retry for an invalid room response %j',
    async payload => {
      vi.mocked(serverApiGet).mockResolvedValue(payload);
      render(await RoomsPage());
      expect(screen.getByRole('alert')).toHaveTextContent('Rooms could not be loaded');
      expect(screen.getByRole('button', { name: 'Retry' }).closest('form')).toHaveAttribute(
        'action',
        '/teams'
      );
      expect(screen.queryByText(/don’t have any rooms yet/i)).not.toBeInTheDocument();
    }
  );

  it('does not request a room list before the browser session is verified', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);
    await expect(RoomsPage()).rejects.toThrow('NEXT_REDIRECT:/login?next=%2Fteams');
    expect(serverApiGet).not.toHaveBeenCalled();
  });

  it('preserves the Rooms destination when the API refuses the session', async () => {
    vi.mocked(serverApiGet).mockRejectedValue(new ServerApiError(401, 'Unauthorized'));
    await expect(RoomsPage()).rejects.toThrow('NEXT_REDIRECT:/login?next=%2Fteams');
  });

  it('offers real rooms when an old team link is opened', () => {
    render(<TeamWorkspacePage />);
    expect(
      screen.getByRole('heading', { name: /team workspaces are unavailable/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open collaboration rooms/i })).toHaveAttribute(
      'href',
      '/teams'
    );
    expect(
      screen.queryByRole('button', { name: /new file|invite member|delete team/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
  });
});

describe('Creating a room', () => {
  function fillRoomName() {
    fireEvent.change(screen.getByRole('textbox', { name: 'Room name' }), {
      target: { value: '  Sprint review  ' },
    });
  }

  it('creates one private room and opens its canonical editor', async () => {
    let resolve!: (result: Response) => void;
    fetchMock.mockReturnValue(
      new Promise(done => {
        resolve = done;
      })
    );
    render(<NewRoomForm />);
    const submit = screen.getByRole('button', { name: /create private room/i });
    expect(submit).toBeDisabled();

    fillRoomName();
    fireEvent.click(submit);
    fireEvent.submit(submit.closest('form')!);

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/canvas/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sprint review' }),
    });
    expect(submit).toBeDisabled();

    await act(async () => {
      resolve(Response.json({ roomId: 'sprint' }));
    });
    expect(push).toHaveBeenCalledWith('/canvas/sprint');
  });

  it('keeps the room name after a failed request and supports retry', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Rate limited' }, { status: 429 }));
    render(<NewRoomForm />);
    fillRoomName();
    fireEvent.click(screen.getByRole('button', { name: /create private room/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Room creation is temporarily limited'
    );
    expect(screen.getByRole('textbox', { name: 'Room name' })).toHaveValue('  Sprint review  ');
    expect(screen.getByRole('button', { name: /create private room/i })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });
});
