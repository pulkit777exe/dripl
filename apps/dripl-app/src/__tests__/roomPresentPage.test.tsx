import { Suspense } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

type CanvasRoomResponse = Awaited<ReturnType<typeof import('@/lib/api').apiClient.getCanvasRoom>>;

const getCanvasRoom = vi.hoisted(() => vi.fn<(roomId: string) => Promise<CanvasRoomResponse>>());
const bootstrapProps = vi.hoisted(() => vi.fn<(props: CanvasBootstrapProps) => void>());

vi.mock('@/lib/api', () => ({ apiClient: { getCanvasRoom } }));

vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: (props: import('@/components/canvas/CanvasBootstrap').CanvasBootstrapProps) => {
    bootstrapProps(props);
    return <div data-testid="canvas-bootstrap" />;
  },
}));

vi.mock('@/components/canvas/CanvasControls', () => ({
  CanvasControls: () => <div data-testid="canvas-controls" />,
}));

import RoomPresentPage from '@/app/room/[roomSlug]/present/page';
import type { CanvasBootstrapProps } from '@/components/canvas/CanvasBootstrap';

const SLUG = 'design-review';

function roomResponse(overrides: Partial<CanvasRoomResponse['room']> = {}): CanvasRoomResponse {
  return {
    room: {
      id: 'room-1',
      slug: SLUG,
      name: 'Design Review',
      isPublic: true,
      content: JSON.stringify({ elements: [{ id: 'shared-1', type: 'ellipse' }] }),
      ...overrides,
    },
  };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function withSuspense(node: React.ReactElement) {
  return <Suspense fallback={<div data-testid="suspense-fallback" />}>{node}</Suspense>;
}

async function renderPage(slug = SLUG) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(withSuspense(<RoomPresentPage params={Promise.resolve({ roomSlug: slug })} />));
  });
  return result;
}

async function settle(): Promise<void> {
  await act(async () => {});
}

async function navigateTo(
  rendered: { rerender: (ui: React.ReactElement) => void },
  roomSlug: string
): Promise<void> {
  await act(async () => {
    rendered.rerender(withSuspense(<RoomPresentPage params={Promise.resolve({ roomSlug })} />));
  });
  await settle();
}

function sentProps(): CanvasBootstrapProps {
  const call = bootstrapProps.mock.calls.at(-1);
  if (call === undefined) throw new Error('CanvasBootstrap was never rendered');
  return call[0];
}

function initialData(): unknown {
  const props = sentProps();
  if (props.mode !== 'file') throw new Error(`expected file mode, got ${props.mode}`);
  return props.initialData;
}

beforeEach(() => {
  vi.clearAllMocks();
  getCanvasRoom.mockResolvedValue(roomResponse());
});

describe('/room/[roomSlug]/present — while the room is fetched', () => {
  it('says it is loading before the room arrives', async () => {
    const request = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValue(request.promise);
    await renderPage();

    await settle();

    expect(screen.getByRole('heading', { name: 'Loading presentation' })).toBeInTheDocument();
    expect(screen.getByText('Fetching the shared scene…')).toBeInTheDocument();
  });

  it('mounts no canvas while the room is still loading', async () => {
    const request = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValue(request.promise);
    await renderPage();

    await settle();

    expect(screen.queryByTestId('canvas-bootstrap')).not.toBeInTheDocument();
    expect(bootstrapProps).not.toHaveBeenCalled();
  });

  it('requests the room named by the route slug', async () => {
    await renderPage('a-different-room');

    await settle();

    expect(getCanvasRoom).toHaveBeenCalledWith('a-different-room');
  });
});

describe('/room/[roomSlug]/present — a room that loads', () => {
  it('hands the canvas the parsed room content', async () => {
    const content = { elements: [{ id: 'shared-1' }], appState: { zoom: 3 } };
    getCanvasRoom.mockResolvedValue(roomResponse({ content: JSON.stringify(content) }));
    await renderPage();

    await settle();

    expect(initialData()).toEqual(content);
  });

  it('mounts the canvas read-only', async () => {
    await renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ mode: 'file', theme: 'light', readOnly: true });
  });

  it('replaces any cached scene rather than offering to reuse it', async () => {
    await renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ mode: 'file', replaceExisting: true });
  });

  it('offers no canvas controls', async () => {
    await renderPage();

    await settle();

    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
    expect(screen.queryByTestId('canvas-controls')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('renders no room chrome, so no name can sit beside the scene', async () => {
    getCanvasRoom.mockResolvedValue(roomResponse({ name: 'Launch Plan' }));
    await renderPage();

    await settle();

    expect(initialData()).toMatchObject({ elements: [{ id: 'shared-1' }] });
    expect(screen.queryByText('Launch Plan')).not.toBeInTheDocument();
    expect(screen.queryByText('Design Review')).not.toBeInTheDocument();
  });

  it('does not re-fetch on a re-render with the same slug', async () => {
    const params = Promise.resolve({ roomSlug: SLUG });
    let rerender!: ReturnType<typeof render>['rerender'];
    await act(async () => {
      ({ rerender } = render(withSuspense(<RoomPresentPage params={params} />)));
    });
    expect(getCanvasRoom).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender(withSuspense(<RoomPresentPage params={params} />));
    });

    expect(getCanvasRoom).toHaveBeenCalledTimes(1);
  });

  it('re-fetches and re-renders when the route hands it a different slug', async () => {
    getCanvasRoom
      .mockResolvedValueOnce(roomResponse({ content: '{"elements":[{"id":"from-first"}]}' }))
      .mockResolvedValueOnce(roomResponse({ content: '{"elements":[{"id":"from-second"}]}' }));
    const first = await renderPage('first-room');
    await settle();
    expect(initialData()).toMatchObject({ elements: [{ id: 'from-first' }] });

    await navigateTo(first, 'second-room');

    expect(getCanvasRoom).toHaveBeenCalledTimes(2);
    expect(getCanvasRoom).toHaveBeenLastCalledWith('second-room');
    expect(initialData()).toMatchObject({ elements: [{ id: 'from-second' }] });
  });
});

describe('/room/[roomSlug]/present — content that will not parse', () => {
  it.each([
    ['truncated JSON', '{"elements":['],
    ['an empty string', ''],
    ['a bare word', 'not json at all'],
  ])('renders an empty scene when the content is %s', async (_label, content) => {
    getCanvasRoom.mockResolvedValue(roomResponse({ content }));
    await renderPage();

    await settle();

    expect(initialData()).toEqual({ elements: [] });
    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
    expect(screen.queryByText('Room unavailable')).not.toBeInTheDocument();
  });

  it('keeps the declared empty-scene default when parsing fails', async () => {
    getCanvasRoom.mockResolvedValue(roomResponse({ content: '{' }));
    await renderPage();

    await settle();

    expect(initialData()).toStrictEqual({ elements: [] });
  });

  it('treats a stored JSON null as loaded rather than as still loading', async () => {
    getCanvasRoom.mockResolvedValue(roomResponse({ content: 'null' }));
    await renderPage();

    await settle();

    expect(screen.queryByText('Fetching the shared scene…')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Loading presentation' })).not.toBeInTheDocument();
    expect(initialData()).toBeNull();
  });

  it('has not resolved content before the response lands', async () => {
    const request = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValue(request.promise);
    await renderPage();

    await settle();

    expect(screen.getByRole('heading', { name: 'Loading presentation' })).toBeInTheDocument();
    expect(bootstrapProps).not.toHaveBeenCalled();

    await act(async () => request.resolve(roomResponse({ content: 'null' })));
    expect(initialData()).toBeNull();
  });

  it('passes parseable content through untouched', async () => {
    const content = { elements: [{ id: 'a' }, { id: 'b' }] };
    getCanvasRoom.mockResolvedValue(roomResponse({ content: JSON.stringify(content) }));
    await renderPage();

    await settle();

    expect(initialData()).toEqual(content);
  });
});

describe('/room/[roomSlug]/present — a room that will not load', () => {
  it.each([
    ['the room is private', new Error('Room not found')],
    ['the request was refused', new Error('You do not have access to this room')],
    ['the transport failed', new TypeError('fetch failed')],
  ])('shows the message the server refused because %s', async (_label, failure) => {
    getCanvasRoom.mockRejectedValue(failure);
    await renderPage();

    await settle();

    expect(screen.getByRole('heading', { name: 'Room unavailable' })).toBeInTheDocument();
    expect(screen.getByText(failure.message)).toBeInTheDocument();
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    getCanvasRoom.mockRejectedValue('kaboom');
    await renderPage();

    await settle();

    expect(screen.getByText('Unable to load room.')).toBeInTheDocument();
  });

  it('renders no canvas and no controls when the request fails', async () => {
    getCanvasRoom.mockRejectedValue(new Error('Room not found'));
    await renderPage();

    await settle();

    expect(screen.queryByTestId('canvas-bootstrap')).not.toBeInTheDocument();
    expect(screen.queryByTestId('canvas-controls')).not.toBeInTheDocument();
    expect(bootstrapProps).not.toHaveBeenCalled();
  });

  it('replaces the loading message with the failure', async () => {
    const request = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValue(request.promise);
    await renderPage();
    await settle();
    expect(screen.getByRole('heading', { name: 'Loading presentation' })).toBeInTheDocument();

    await act(async () => request.reject(new Error('Room not found')));

    expect(screen.queryByText('Fetching the shared scene…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Room unavailable' })).toBeInTheDocument();
    expect(screen.getByText('Room not found')).toBeInTheDocument();
  });

  it('ignores a failure from a request the route has moved on from', async () => {
    const abandoned = deferred<CanvasRoomResponse>();
    const current = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValueOnce(abandoned.promise).mockReturnValueOnce(current.promise);
    const first = await renderPage('first-room');
    await settle();

    await navigateTo(first, 'second-room');
    await act(async () => abandoned.reject(new Error('Room not found')));

    expect(screen.queryByText('Room unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Loading presentation' })).toBeInTheDocument();

    await act(async () =>
      current.resolve(roomResponse({ content: '{"elements":[{"id":"second"}]}' }))
    );
    expect(screen.queryByText('Room unavailable')).not.toBeInTheDocument();
    expect(initialData()).toMatchObject({ elements: [{ id: 'second' }] });
  });
});

describe('/room/[roomSlug]/present — leaving before the room arrives', () => {
  it('renders no canvas when the presenter leaves before the response', async () => {
    const request = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValue(request.promise);
    const { unmount } = await renderPage();

    unmount();
    await act(async () => request.resolve(roomResponse()));

    expect(bootstrapProps).not.toHaveBeenCalled();
    expect(screen.queryByTestId('canvas-controls')).not.toBeInTheDocument();
  });

  it('lets the current request win when an abandoned one resolves late', async () => {
    const slow = deferred<CanvasRoomResponse>();
    const fast = deferred<CanvasRoomResponse>();
    getCanvasRoom.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
    const first = await renderPage('first-room');
    await settle();

    await navigateTo(first, 'second-room');
    const secondScene = { elements: [{ id: 'from-second' }] };
    await act(async () => fast.resolve(roomResponse({ content: JSON.stringify(secondScene) })));
    expect(initialData()).toEqual(secondScene);

    await act(async () =>
      slow.resolve(roomResponse({ content: JSON.stringify({ elements: [{ id: 'from-first' }] }) }))
    );

    expect(initialData()).toEqual(secondScene);
  });
});
