import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const redirect = vi.hoisted(() =>
  vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
);

const serverApiGet = vi.hoisted(() =>
  vi.fn<(path: string, options: { token: string | null; cache: string }) => Promise<unknown>>()
);

const routeProps = vi.hoisted(() => vi.fn<(props: { roomId: string }) => void>());
const logError = vi.hoisted(() => vi.fn<(message: string) => void>());

vi.mock('next/navigation', () => ({ redirect }));

vi.mock('@/lib/server/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/server/api')>();
  return { ...actual, serverApiGet };
});

vi.mock('@/lib/server/session', () => ({
  readSessionUserId: vi.fn(),
  readSessionBearer: vi.fn(),
}));

vi.mock('@/components/canvas/CanvasRoomRoute', () => ({
  CanvasRoomRoute: (props: { roomId: string }) => {
    routeProps(props);
    return <div data-testid="canvas-room-route" />;
  },
}));

vi.mock('@dripl/common', async importOriginal => {
  const actual = await importOriginal<typeof import('@dripl/common')>();
  return { ...actual, logError };
});

import { ServerApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import CanvasFilePage from '@/app/canvas/[fileId]/page';

const ROOM_ID = 'room-abc';
const TOKEN = 'session-token-value';
const USER_ID = 'user-1';

function roomResponse(
  overrides: Partial<{
    id: string;
    slug: string;
    name: string;
    isPublic: boolean;
    content: string;
  }> = {}
) {
  return {
    room: {
      id: ROOM_ID,
      slug: 'design-review',
      name: 'Design Review',
      isPublic: true,
      content: '{"elements":[]}',
      ...overrides,
    },
  };
}

async function renderPage(id = ROOM_ID) {
  const node = await CanvasFilePage({ params: Promise.resolve({ fileId: id }) });
  if (!React.isValidElement(node)) throw new Error('the page returned no element');
  return render(node);
}

async function redirectTargetFor(id = ROOM_ID): Promise<string> {
  try {
    await CanvasFilePage({ params: Promise.resolve({ fileId: id }) });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('NEXT_REDIRECT:')) {
      return error.message.slice('NEXT_REDIRECT:'.length);
    }
    throw error;
  }
  throw new Error('the page did not redirect');
}

function sentRoomId(): string {
  const call = routeProps.mock.calls.at(-1);
  if (call === undefined) throw new Error('CanvasRoomRoute was never rendered');
  return call[0].roomId;
}

function loggedRecord(): Record<string, unknown> {
  const call = logError.mock.calls.at(-1);
  if (call === undefined) throw new Error('logError was never called');
  return JSON.parse(call[0]) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readSessionUserId).mockResolvedValue(USER_ID);
  vi.mocked(readSessionBearer).mockResolvedValue(TOKEN);
  serverApiGet.mockResolvedValue(roomResponse());
});

describe('/canvas/[fileId] — who is asking', () => {
  it('sends an anonymous visitor to sign in without calling the API', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/canvas/${ROOM_ID}`)}`);
    expect(serverApiGet).not.toHaveBeenCalled();
  });

  it('sends a caller with no verified token to sign in', async () => {
    vi.mocked(readSessionBearer).mockResolvedValue(null);

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/canvas/${ROOM_ID}`)}`);
    expect(serverApiGet).not.toHaveBeenCalled();
  });

  it('does not look for a token when there is no user id at all', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    await redirectTargetFor();

    expect(readSessionBearer).not.toHaveBeenCalled();
  });

  it('encodes the room id into the sign-in detour', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    const target = await redirectTargetFor('a/b c&d');

    expect(target).toBe(`/login?next=${encodeURIComponent('/canvas/a/b c&d')}`);
  });

  it('encodes the room id into the upstream path', async () => {
    await renderPage('a/b c');

    expect(serverApiGet.mock.calls[0]?.[0]).toBe('/rooms/a%2Fb%20c');
  });
});

describe('/canvas/[fileId] — the fetch', () => {
  it('asks for an uncached response', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]?.[1].cache).toBe('no-store');
  });

  it('forwards the verified session token', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]?.[1].token).toBe(TOKEN);
  });

  it('mounts the canvas with the slug from the response, not the requested id', async () => {
    serverApiGet.mockResolvedValue(roomResponse({ id: 'other-id', slug: 'renamed-slug' }));

    await renderPage(ROOM_ID);

    expect(sentRoomId()).toBe('renamed-slug');
  });

  it('uses a single identifier when the response agrees with the route', async () => {
    serverApiGet.mockResolvedValue(roomResponse({ id: ROOM_ID, slug: ROOM_ID }));

    await renderPage(ROOM_ID);

    expect(sentRoomId()).toBe(ROOM_ID);
    expect(serverApiGet.mock.calls[0]?.[0]).toBe(`/rooms/${ROOM_ID}`);
  });

  it('mounts the canvas exactly once', async () => {
    await renderPage();

    expect(routeProps).toHaveBeenCalledTimes(1);
    expect(serverApiGet).toHaveBeenCalledTimes(1);
  });
});

describe('/canvas/[fileId] — a refused request', () => {
  it.each([401, 403])('redirects to sign in on a %i', async status => {
    serverApiGet.mockRejectedValue(new ServerApiError(status, 'Not yours'));

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/canvas/${ROOM_ID}`)}`);
  });

  it('carries the room through the refusal so sign-in resumes it', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(403, 'Not yours'));

    const target = await redirectTargetFor('launch-plan');

    expect(target).toBe(`/login?next=${encodeURIComponent('/canvas/launch-plan')}`);
  });

  it('does not render a canvas on a refusal', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(403, 'Not yours'));

    await expect(CanvasFilePage({ params: Promise.resolve({ fileId: ROOM_ID }) })).rejects.toThrow(
      'NEXT_REDIRECT:'
    );
    expect(routeProps).not.toHaveBeenCalled();
  });

  it('does not log a refusal as a failure', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(401, 'Not yours'));

    await expect(CanvasFilePage({ params: Promise.resolve({ fileId: ROOM_ID }) })).rejects.toThrow(
      'NEXT_REDIRECT:'
    );

    expect(logError).not.toHaveBeenCalled();
  });
});

describe('/canvas/[fileId] — a response that is not the room', () => {
  it.each([
    ['a 404', () => new ServerApiError(404, 'Room not found')],
    ['a 500', () => new ServerApiError(500, 'Internal error')],
    ['a transport failure', () => new TypeError('fetch failed')],
  ])(
    'renders the unavailable panel for %s instead of an empty canvas',
    async (_label, makeError) => {
      serverApiGet.mockRejectedValue(makeError());

      await renderPage();

      expect(
        screen.getByText(/This collaboration session has ended or doesn.t exist/i)
      ).toBeInTheDocument();
      expect(routeProps).not.toHaveBeenCalled();
    }
  );

  it('does not sign the caller out when the API itself fails', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(500, 'Internal error'));

    await renderPage();

    expect(redirect).not.toHaveBeenCalled();
    expect(routeProps).not.toHaveBeenCalled();
  });

  it('offers a way to the canvas index from the unavailable panel', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'Room not found'));

    await renderPage();

    expect(screen.getByRole('link', { name: /go to canvas/i })).toHaveAttribute('href', '/canvas');
  });

  it('does not present the room name on a load failure', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'Room not found'));

    await renderPage();

    expect(screen.queryByText('Design Review')).toBeNull();
    expect(routeProps).not.toHaveBeenCalled();
  });

  it('logs a structured failure event for a load failure', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'Room not found'));

    await renderPage();

    expect(loggedRecord()).toMatchObject({
      level: 'error',
      event: 'canvas_room_lookup_failed',
      roomId: ROOM_ID,
    });
  });

  it('records the upstream status when the failure carries one', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(503, 'Upstream down'));

    await renderPage();

    expect(loggedRecord()).toMatchObject({ status: 503 });
  });

  it('omits the status for a failure that carries none', async () => {
    serverApiGet.mockRejectedValue(new TypeError('fetch failed'));

    await renderPage();

    expect(loggedRecord()).toMatchObject({ event: 'canvas_room_lookup_failed', roomId: ROOM_ID });
    expect(Object.keys(loggedRecord())).not.toContain('status');
    expect(
      screen.getByText(/This collaboration session has ended or doesn.t exist/i)
    ).toBeInTheDocument();
  });

  it('never writes the session token into the log record', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'Room not found'));

    await renderPage();

    const [payload] = logError.mock.calls.at(-1) ?? [''];
    expect(typeof payload).toBe('string');
    expect(payload).not.toContain(TOKEN);
    expect(payload).toContain(ROOM_ID);
  });

  it('logs nothing on a successful lookup', async () => {
    await renderPage();

    expect(logError).not.toHaveBeenCalled();
  });
});
