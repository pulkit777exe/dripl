import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

type SharedRoomResponse = Awaited<ReturnType<typeof import('@/lib/api').apiClient.getSharedRoom>>;

const getSharedRoom = vi.hoisted(() => vi.fn<(token: string) => Promise<SharedRoomResponse>>());

const bootstrapProps = vi.hoisted(() => vi.fn<(props: CanvasBootstrapProps) => void>());

vi.mock('@/lib/api', () => ({ apiClient: { getSharedRoom } }));

vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: (props: import('@/components/canvas/CanvasBootstrap').CanvasBootstrapProps) => {
    bootstrapProps(props);
    return <div data-testid="canvas-bootstrap" />;
  },
}));

import { useCanvasStore } from '@/lib/store';
import SharedBoardPage from '@/app/board/[token]/page';
import type { DriplElement } from '@dripl/common';
import type { CanvasBootstrapProps } from '@/components/canvas/CanvasBootstrap';

const TOKEN = 'share-token-abc';

function existingElement(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 10,
    y: 20,
    width: 100,
    height: 60,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
  };
}

function sharedRoomResponse(
  overrides: Partial<SharedRoomResponse['room']> = {}
): SharedRoomResponse {
  return {
    room: {
      id: 'room-1',
      slug: 'design-review',
      name: 'Design Review',
      content: JSON.stringify({ elements: [{ id: 'shared-1', type: 'ellipse' }] }),
      isPublic: false,
      ...overrides,
    },
    permission: 'VIEW',
    expiresAt: '2026-12-31T00:00:00.000Z',
  };
}

function emptyEnvelope(): SharedRoomResponse {
  return null as unknown as SharedRoomResponse;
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

function renderPage(token = TOKEN, paramsPromise?: Promise<{ token: string }>) {
  const params = paramsPromise ?? Promise.resolve({ token });
  return { ...render(<SharedBoardPage params={params} />), params };
}

async function settle(): Promise<void> {
  await act(async () => {});
}

function sentProps(): CanvasBootstrapProps {
  const call = bootstrapProps.mock.calls.at(-1);
  if (call === undefined) throw new Error('CanvasBootstrap was never rendered');
  return call[0];
}

function hasElement(id: string): boolean {
  return useCanvasStore.getState().elements.some(element => element.id === id);
}

beforeEach(() => {
  vi.clearAllMocks();
  getSharedRoom.mockResolvedValue(sharedRoomResponse());
  useCanvasStore.setState({
    elements: [existingElement('mine-1'), existingElement('mine-2')],
    elementsById: new Map([
      ['mine-1', existingElement('mine-1')],
      ['mine-2', existingElement('mine-2')],
    ]),
    selectedIds: new Set(['mine-1']),
    past: [],
    future: [],
  });
});

describe('/board/[token] — while the share request runs', () => {
  it('announces that the board is loading', async () => {
    const request = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValue(request.promise);
    renderPage();

    expect(screen.getByRole('status')).toHaveTextContent('Loading shared board...');
    expect(screen.queryByTestId('canvas-bootstrap')).not.toBeInTheDocument();

    await act(async () => request.resolve(sharedRoomResponse()));
  });

  it('does not claim the link is invalid while the request is still open', async () => {
    const request = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValue(request.promise);
    renderPage();

    expect(screen.queryByText('This share link is invalid or expired.')).not.toBeInTheDocument();
    expect(screen.queryByText('Board unavailable')).not.toBeInTheDocument();

    await act(async () => request.resolve(sharedRoomResponse()));
  });

  it('requests the board named by the route token', async () => {
    renderPage('a-different-token');

    await settle();

    expect(getSharedRoom).toHaveBeenCalledWith('a-different-token');
  });
});

describe('/board/[token] — a shared board that loads', () => {
  it('names the room and states that the view is read-only', async () => {
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ name: 'Q3 Architecture' }));
    renderPage();

    await settle();

    expect(screen.getByText(/Q3 Architecture/)).toHaveTextContent(
      'Q3 Architecture · Read-only shared preview'
    );
  });

  it('mounts the canvas read-only', async () => {
    renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ mode: 'file', theme: 'light', readOnly: true });
  });

  it('asks the canvas to replace any cached scene', async () => {
    renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ replaceExisting: true });
  });

  it('hands the canvas the parsed room content', async () => {
    const content = { elements: [{ id: 'shared-1', type: 'ellipse' }], appState: { zoom: 2 } };
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ content: JSON.stringify(content) }));
    renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ initialData: content });
  });

  it('empties the previous canvas before showing the shared scene', async () => {
    expect(hasElement('mine-1')).toBe(true);

    renderPage();
    await settle();

    expect(useCanvasStore.getState().elements).toEqual([]);
  });

  it('drops a selection made on the previous canvas', async () => {
    expect(useCanvasStore.getState().selectedIds.size).toBe(1);

    renderPage();
    await settle();

    expect(useCanvasStore.getState().selectedIds.size).toBe(0);
  });

  it('wipes without recording an undo step', async () => {
    renderPage();
    await settle();

    expect(useCanvasStore.getState().past).toEqual([]);
  });

  it('renders the canvas exactly once', async () => {
    renderPage();
    await settle();

    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
    expect(bootstrapProps).toHaveBeenCalledTimes(1);
  });

  it('does not re-fetch on a re-render with the same params', async () => {
    const params = Promise.resolve({ token: TOKEN });
    const { rerender } = render(<SharedBoardPage params={params} />);
    await settle();
    expect(getSharedRoom).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender(<SharedBoardPage params={params} />);
    });

    expect(getSharedRoom).toHaveBeenCalledTimes(1);
  });

  it('re-fetches when the route hands it a new params promise', async () => {
    const { rerender } = render(<SharedBoardPage params={Promise.resolve({ token: 'first' })} />);
    await settle();
    expect(getSharedRoom).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender(<SharedBoardPage params={Promise.resolve({ token: 'second' })} />);
    });
    await settle();

    expect(getSharedRoom).toHaveBeenCalledTimes(2);
    expect(getSharedRoom).toHaveBeenLastCalledWith('second');
  });
});

describe('/board/[token] — content that will not parse', () => {
  it.each([
    ['truncated JSON', '{"elements":['],
    ['an empty string', ''],
    ['a bare word', 'not json at all'],
  ])('degrades to an empty scene when the content is %s', async (_label, content) => {
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ content }));
    renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ initialData: { elements: [] } });
    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
  });

  it('falls back to an object carrying an elements array', async () => {
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ content: '{' }));
    renderPage();

    await settle();

    const props = sentProps();
    expect(props.mode === 'file' ? props.initialData : null).toEqual({
      elements: [],
    });
  });

  it('passes a valid JSON scalar through to the canvas unchanged', async () => {
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ content: '42' }));
    renderPage();

    await settle();

    const props = sentProps();
    expect(props.mode === 'file' ? props.initialData : undefined).toBe(42);
    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
  });

  it('renders an empty scene when the room is legitimately empty', async () => {
    getSharedRoom.mockResolvedValue(sharedRoomResponse({ content: '{"elements":[]}' }));
    renderPage();

    await settle();

    expect(sentProps()).toMatchObject({ initialData: { elements: [] } });
    expect(screen.queryByText('Board unavailable')).not.toBeInTheDocument();
  });
});

describe('/board/[token] — a board that will not load', () => {
  it.each([
    ['the link was revoked', new Error('Share link has been revoked')],
    ['the link expired', new Error('This share link has expired')],
    ['the transport failed', new TypeError('fetch failed')],
  ])('shows the message the server refused %s with', async (_label, failure) => {
    getSharedRoom.mockRejectedValue(failure);
    renderPage();

    await settle();

    expect(screen.getByRole('heading', { name: 'Board unavailable' })).toBeInTheDocument();
    expect(screen.getByText(failure.message)).toBeInTheDocument();
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    getSharedRoom.mockRejectedValue('kaboom');
    renderPage();

    await settle();

    expect(screen.getByText('Unable to load this board.')).toBeInTheDocument();
  });

  it('renders no canvas when the request fails', async () => {
    getSharedRoom.mockRejectedValue(new Error('Share link has been revoked'));
    renderPage();

    await settle();

    expect(screen.queryByTestId('canvas-bootstrap')).not.toBeInTheDocument();
    expect(bootstrapProps).not.toHaveBeenCalled();
  });

  it('leaves the previous canvas untouched when the request fails', async () => {
    getSharedRoom.mockRejectedValue(new Error('Share link has been revoked'));
    renderPage();

    await settle();

    expect(hasElement('mine-1')).toBe(true);
    expect(hasElement('mine-2')).toBe(true);
    expect(useCanvasStore.getState().selectedIds.has('mine-1')).toBe(true);
  });

  it('leaves the loading state on the failure path', async () => {
    getSharedRoom.mockRejectedValue(new Error('Share link has been revoked'));
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Loading shared board...');

    await settle();

    expect(screen.queryByText('Loading shared board...')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Board unavailable' })).toBeInTheDocument();
  });

  it('renders the unavailable panel when the response carries no room', async () => {
    getSharedRoom.mockResolvedValue(emptyEnvelope());
    renderPage();

    await settle();

    expect(screen.getByRole('heading', { name: 'Board unavailable' })).toBeInTheDocument();
    expect(screen.getByText('This share link is invalid or expired.')).toBeInTheDocument();
    expect(bootstrapProps).not.toHaveBeenCalled();
  });
});

describe('/board/[token] — leaving before the board arrives', () => {
  it('does not wipe the store when the visitor leaves before the response', async () => {
    const request = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValue(request.promise);
    const { unmount } = renderPage();

    unmount();
    await act(async () => request.resolve(sharedRoomResponse()));

    expect(hasElement('mine-1')).toBe(true);
    expect(hasElement('mine-2')).toBe(true);
    expect(useCanvasStore.getState().selectedIds.has('mine-1')).toBe(true);
  });

  it('does not report a failure for a component that has already unmounted', async () => {
    const request = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValue(request.promise);
    const { unmount } = renderPage();

    unmount();
    await act(async () => request.reject(new Error('Share link has been revoked')));

    expect(screen.queryByText('Board unavailable')).not.toBeInTheDocument();
  });

  it('keeps the loading screen up while the current request is still open', async () => {
    const abandoned = deferred<SharedRoomResponse>();
    const current = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValueOnce(abandoned.promise).mockReturnValueOnce(current.promise);
    const first = renderPage('first-token');
    await settle();

    await act(async () => {
      first.rerender(<SharedBoardPage params={Promise.resolve({ token: 'second-token' })} />);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Loading shared board...');

    await act(async () => abandoned.resolve(sharedRoomResponse({ name: 'First Board' })));
    expect(screen.getByRole('status')).toHaveTextContent('Loading shared board...');
    expect(screen.queryByText('This share link is invalid or expired.')).not.toBeInTheDocument();

    await act(async () => current.resolve(sharedRoomResponse({ name: 'Second Board' })));
    expect(screen.getByText(/Second Board/)).toBeInTheDocument();
  });

  it('lets the current request win when an abandoned one resolves late', async () => {
    const slow = deferred<SharedRoomResponse>();
    const fast = deferred<SharedRoomResponse>();
    getSharedRoom.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
    const first = renderPage('first-token');
    await settle();

    await act(async () => {
      first.rerender(<SharedBoardPage params={Promise.resolve({ token: 'second-token' })} />);
    });
    await act(async () => fast.resolve(sharedRoomResponse({ name: 'Second Board' })));
    expect(screen.getByText(/Second Board/)).toBeInTheDocument();

    await act(async () => slow.resolve(sharedRoomResponse({ name: 'First Board' })));

    expect(screen.getByText(/Second Board/)).toBeInTheDocument();
    expect(screen.queryByText(/First Board/)).not.toBeInTheDocument();
  });
});
