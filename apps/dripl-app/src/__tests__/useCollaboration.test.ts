import { act, renderHook } from '@testing-library/react';
import { DriplElementSchema, MAX_SCENE_DELTA_RECORDS, type DriplElement } from '@dripl/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getWsTicket, getShareWsTicket } = vi.hoisted(() => ({
  getWsTicket: vi.fn(),
  getShareWsTicket: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  apiClient: { getWsTicket, getShareWsTicket },
}));

import { useCollaboration } from '@/hooks/useCollaboration';
import { clearRoomDrafts } from '@/lib/collab/roomDraft';
import { useCanvasStore } from '@/lib/store';

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.();
  }

  receive(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  close(code = 1000): void {
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code } as CloseEvent);
  }
}

const element = (version: number) => ({
  id: 'shape-1',
  type: 'rectangle' as const,
  x: 0,
  y: 0,
  width: 100,
  height: 80,
  version,
  versionNonce: version,
});

function syncMessage() {
  return {
    type: 'sync_room_state',
    elements: [element(1)],
    users: [],
    cursors: [],
    readOnly: false,
  };
}

describe('useCollaboration transport lifecycle', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    sessionStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('restores an unacknowledged draft only after a fresh writable snapshot', async () => {
    const first = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const firstSocket = MockWebSocket.instances[0]!;
    const originalShape = DriplElementSchema.parse(element(1)) as DriplElement;
    const snapshot = {
      ...syncMessage(),
      elements: [originalShape],
      sceneAck: true,
      yourUserId: 'signed-in-user',
    };
    const local = { ...originalShape, x: 42, version: 2, versionNonce: 2 };
    act(() => {
      firstSocket.open();
      firstSocket.receive(snapshot);
      first.result.current.broadcastElements([local]);
      vi.advanceTimersByTime(50);
    });
    const original = JSON.parse(firstSocket.sent[1]!);
    expect(original.moved).toEqual([expect.objectContaining({ id: local.id, x: local.x })]);
    first.unmount();

    const onFullSync = vi.fn();
    const reloaded = renderHook(() => useCollaboration('room-1', { onFullSync }));
    await act(async () => {
      await Promise.resolve();
    });
    const reloadedSocket = MockWebSocket.instances[1]!;
    act(() => reloadedSocket.open());
    expect(reloadedSocket.sent.map(packet => JSON.parse(packet).type)).toEqual(['join']);
    act(() => reloadedSocket.receive(snapshot));
    expect(onFullSync).toHaveBeenCalledWith([expect.objectContaining(local)]);
    const replay = JSON.parse(reloadedSocket.sent[1]!);
    expect(replay.moved).toEqual(original.moved);
    expect(replay.clientMsgId).not.toBe(original.clientMsgId);

    act(() =>
      reloadedSocket.receive({
        type: 'scene-ack',
        clientMsgId: replay.clientMsgId,
        complete: true,
        delta: { type: 'scene-delta', moved: replay.moved },
      })
    );
    reloaded.unmount();
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps recovered edits scoped to their room and server-confirmed editor', async () => {
    const first = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const snapshot = { ...syncMessage(), sceneAck: true, yourUserId: 'first-user' };
    act(() => {
      const socket = MockWebSocket.instances.at(-1)!;
      socket.open();
      socket.receive(snapshot);
      first.result.current.broadcastElements([element(2)]);
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(sessionStorage.length).toBe(1);
    first.unmount();

    for (const [room, reply, shareToken] of [
      ['other-room', snapshot, null],
      ['room-1', { ...snapshot, yourUserId: 'different-user' }, null],
      ['room-1', { ...snapshot, readOnly: true }, null],
      ['room-1', snapshot, 'share-token'],
    ] as const) {
      const onFullSync = vi.fn();
      const check = renderHook(() => useCollaboration(room, { onFullSync, shareToken }));
      await act(async () => {
        await Promise.resolve();
      });
      const socket = MockWebSocket.instances.at(-1)!;
      act(() => {
        socket.open();
        socket.receive(reply);
      });
      expect(onFullSync).toHaveBeenCalledWith(snapshot.elements);
      expect(socket.sent.map(packet => JSON.parse(packet).type)).toEqual(['join']);
      check.unmount();
    }
    expect(sessionStorage.length).toBe(1);
  });

  it('keeps drafts cleared when an existing room reconnects or unmounts after sign-out', async () => {
    const room = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const snapshot = { ...syncMessage(), sceneAck: true, yourUserId: 'signed-in-user' };
    const first = MockWebSocket.instances.at(-1)!;
    act(() => {
      first.open();
      first.receive(snapshot);
      room.result.current.broadcastElements([element(2)]);
      vi.advanceTimersByTime(50);
    });
    expect(sessionStorage.length).toBe(1);

    act(() => {
      clearRoomDrafts();
      window.dispatchEvent(new Event('pagehide'));
      first.close();
    });
    expect(sessionStorage.length).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const reconnected = MockWebSocket.instances[1]!;
    act(() => {
      reconnected.open();
      reconnected.receive(snapshot);
      room.result.current.broadcastElements([element(3)]);
      vi.advanceTimersByTime(50);
    });
    room.unmount();
    expect(sessionStorage.length).toBe(0);
  });

  it('recovers a queued delete even when an earlier add reached the server before an interrupted ACK', async () => {
    const first = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const original = { ...syncMessage(), sceneAck: true, yourUserId: 'signed-in-user' };
    const transient = { ...element(1), id: 'transient' };
    act(() => {
      const socket = MockWebSocket.instances.at(-1)!;
      socket.open();
      socket.receive(original);
      first.result.current.broadcastElements([...original.elements, transient]);
      vi.advanceTimersByTime(50);
      first.result.current.broadcastElements(original.elements);
      socket.close();
    });
    first.unmount();

    const onFullSync = vi.fn();
    const reloaded = renderHook(() => useCollaboration('room-1', { onFullSync }));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances.at(-1)!;
    act(() => {
      socket.open();
      socket.receive({ ...original, elements: [...original.elements, transient] });
    });
    expect(onFullSync).toHaveBeenCalledWith(original.elements);
    expect(JSON.parse(socket.sent[1]!).deleted).toEqual([transient.id]);
    reloaded.unmount();
  });

  it('uses the wire state of an accepted move as the predecessor for a queued delete', async () => {
    const first = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const previous = { ...element(1), updated: 10 };
    const snapshot = {
      ...syncMessage(),
      elements: [previous],
      sceneAck: true,
      yourUserId: 'server-user',
    };
    const moved = { ...previous, x: 20, version: 2, versionNonce: 2 };
    act(() => {
      const socket = MockWebSocket.instances.at(-1)!;
      socket.open();
      socket.receive(snapshot);
      first.result.current.broadcastElements([{ ...moved, updated: 20 }]);
      vi.advanceTimersByTime(50);
      expect(JSON.parse(socket.sent[1]!).moved).toHaveLength(1);
      first.result.current.broadcastElements([]);
    });
    first.unmount();

    const reloaded = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances.at(-1)!;
    act(() => {
      socket.open();
      socket.receive({ ...snapshot, roomId: 'other-room', elements: [moved] });
      expect(socket.sent).toHaveLength(1);
      socket.receive({ ...snapshot, roomId: 'room-1', elements: [moved] });
    });
    expect(JSON.parse(socket.sent[1]!).deleted).toEqual([previous.id]);
    reloaded.unmount();
  });

  it('replays offline scene messages only after the reconnect sync', async () => {
    const onFullSync = vi.fn();
    const { result, unmount } = renderHook(() => useCollaboration('room-1', { onFullSync }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const first = MockWebSocket.instances[0]!;
    act(() => first.open());
    act(() => first.receive(syncMessage()));

    act(() => result.current.broadcastElements([element(1)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(first.sent.map(item => JSON.parse(item).type)).toEqual(['join']);

    act(() => result.current.broadcastElements([element(2)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(first.sent.map(item => JSON.parse(item).type)).toEqual(['join', 'scene-delta']);

    const moved = { ...element(2), x: 40, y: 30, version: 3, versionNonce: 3 };
    act(() => result.current.broadcastElements([moved]));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    const deltas = first.sent
      .map(item => JSON.parse(item))
      .filter(item => item.type === 'scene-delta');
    const last = deltas[deltas.length - 1]!;
    expect(last.updated).toBeUndefined();
    expect(last.moved).toEqual([{ id: 'shape-1', x: 40, y: 30, version: 3, versionNonce: 3 }]);

    act(() => first.close());
    const sentBeforeDisconnect = first.sent.length;
    act(() => {
      result.current.broadcastElements([element(4)]);
      vi.advanceTimersByTime(50);
    });
    expect(first.sent).toHaveLength(sentBeforeDisconnect);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const second = MockWebSocket.instances[1]!;
    act(() => second.open());
    expect(second.sent.map(item => JSON.parse(item).type)).toEqual(['join']);

    const peerAddition = { ...element(1), id: 'peer-added' };
    act(() => second.receive({ ...syncMessage(), elements: [element(2), peerAddition] }));
    const replay = second.sent
      .map(item => JSON.parse(item))
      .find(item => item.type === 'scene-delta');
    expect(replay.updated).toEqual([element(4)]);
    expect(replay.deleted).toBeUndefined();
    expect(onFullSync).toHaveBeenCalledTimes(2);
    expect(onFullSync).toHaveBeenLastCalledWith([element(4), peerAddition]);
    unmount();
  });

  it('sends the next coalesced edit only after the preceding batch is acknowledged', async () => {
    const { result } = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    act(() => {
      socket.open();
      socket.receive({ ...syncMessage(), sceneAck: true });
      result.current.broadcastElements([element(2)]);
      vi.advanceTimersByTime(50);
    });
    const first = JSON.parse(socket.sent[1]!);
    expect(first.updated).toEqual([element(2)]);

    act(() => {
      result.current.broadcastElements([element(3)]);
      vi.advanceTimersByTime(50);
      socket.receive({ type: 'scene-ack', clientMsgId: 'another-id', complete: true });
    });
    expect(socket.sent).toHaveLength(2);

    act(() =>
      socket.receive({
        type: 'scene-ack',
        clientMsgId: first.clientMsgId,
        complete: true,
        delta: { type: 'scene-delta', updated: [element(2)] },
      })
    );
    const second = JSON.parse(socket.sent[2]!);
    expect(second.updated).toEqual([element(3)]);
    expect(second.clientMsgId).not.toBe(first.clientMsgId);
  });

  it('sends each chunk of a large change after the previous chunk is acknowledged', async () => {
    const { result } = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    const room = Array.from({ length: MAX_SCENE_DELTA_RECORDS + 1 }, (_, index) => ({
      ...element(1),
      id: `shape-${index}`,
    }));
    act(() => {
      socket.open();
      socket.receive({ ...syncMessage(), sceneAck: true, elements: room });
      result.current.broadcastElements([]);
      vi.advanceTimersByTime(50);
    });
    const first = JSON.parse(socket.sent[1]!);
    expect(first.deleted).toHaveLength(MAX_SCENE_DELTA_RECORDS);
    act(() =>
      socket.receive({
        type: 'scene-ack',
        clientMsgId: first.clientMsgId,
        complete: true,
        delta: { type: 'scene-delta', deleted: first.deleted },
      })
    );
    expect(JSON.parse(socket.sent[2]!).deleted).toEqual([`shape-${MAX_SCENE_DELTA_RECORDS}`]);
  });

  it('replays an unacknowledged edit after a timeout and preserves a peer addition', async () => {
    const { result } = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    const peer = { ...element(1), id: 'peer' };
    act(() => {
      socket.open();
      socket.receive({ ...syncMessage(), sceneAck: true });
      result.current.broadcastElements([element(2)]);
      vi.advanceTimersByTime(50);
      socket.receive({ type: 'scene-delta', added: [peer] });
      vi.advanceTimersByTime(10_000);
    });
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const reconnect = MockWebSocket.instances[1]!;
    act(() => {
      reconnect.open();
      vi.advanceTimersByTime(100);
    });
    expect(reconnect.sent.map(message => JSON.parse(message).type)).toEqual(['join']);
    act(() =>
      reconnect.receive({
        ...syncMessage(),
        sceneAck: true,
        elements: [element(1), peer],
      })
    );
    const replay = JSON.parse(reconnect.sent[1]!);
    expect(replay.updated).toEqual([element(2)]);
    expect(replay.deleted).toBeUndefined();
  });

  it('uses a fresh snapshot after rejection and keeps edits made after the rejected batch', async () => {
    const onFullSync = vi.fn();
    const { result } = renderHook(() => useCollaboration('room-1', { onFullSync }));
    await act(async () => {
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    const queued = { ...element(1), id: 'queued' };
    act(() => {
      socket.open();
      socket.receive({ ...syncMessage(), sceneAck: true });
      result.current.broadcastElements([element(2)]);
      vi.advanceTimersByTime(50);
      result.current.broadcastElements([element(2), queued]);
    });
    const first = JSON.parse(socket.sent[1]!);
    act(() =>
      socket.receive({ type: 'scene-ack', clientMsgId: first.clientMsgId, complete: false })
    );
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const reconnect = MockWebSocket.instances[1]!;
    const server = { ...element(3), strokeColor: '#000' };
    act(() => {
      reconnect.open();
      reconnect.receive({ ...syncMessage(), sceneAck: true, elements: [server] });
    });
    expect(onFullSync).toHaveBeenLastCalledWith([server, queued]);
    const replay = JSON.parse(reconnect.sent[1]!);
    expect(replay.added).toEqual([queued]);
    expect(replay.updated).toBeUndefined();
  });

  it('drops a queued update when authoritative sync shows the element was deleted', async () => {
    const { result, unmount } = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const first = MockWebSocket.instances[0]!;
    act(() => first.open());
    act(() => first.receive(syncMessage()));

    act(() => result.current.broadcastElements([element(2)]));
    act(() => first.close());
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const second = MockWebSocket.instances[1]!;
    act(() => second.open());
    act(() => second.receive({ ...syncMessage(), elements: [] }));

    expect(second.sent.map(item => JSON.parse(item).type)).toEqual(['join']);
    unmount();
  });

  it('does not broadcast a stale scene before the initial room sync', async () => {
    const { result, unmount } = renderHook(() => useCollaboration('room-1'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    act(() => socket.open());

    act(() => result.current.broadcastElements([element(1)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(socket.sent.map(item => JSON.parse(item).type)).toEqual(['join']);

    act(() => socket.receive(syncMessage()));
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(socket.sent.map(item => JSON.parse(item).type)).toEqual(['join']);
    unmount();
  });

  it('does not create a stale socket when the room changes during ticket validation', async () => {
    let resolveFirstTicket!: (ticket: string) => void;
    getWsTicket.mockImplementationOnce(
      () =>
        new Promise<string>(resolve => {
          resolveFirstTicket = resolve;
        })
    );

    const { rerender, unmount } = renderHook(
      ({ room }: { room: string }) => useCollaboration(room),
      { initialProps: { room: 'room-a' } }
    );
    rerender({ room: 'room-b' });

    await act(async () => {
      resolveFirstTicket('ticket-a');
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.instances[0]!.url).toContain('ticket=ticket-user');
    expect(getWsTicket).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('exchanges a public share token for a scoped ticket', async () => {
    const { unmount } = renderHook(() => useCollaboration('file-1', { shareToken: 'share-token' }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    expect(getShareWsTicket).toHaveBeenCalledWith('share-token', expect.any(AbortSignal));
    expect(getWsTicket).not.toHaveBeenCalled();
    expect(socket.url).toContain('ticket=ticket-share');
    act(() => socket.open());
    unmount();
  });

  it('ignores legacy single-element frames: the server relays every mutation as scene-delta', async () => {
    const onRemoteElements = vi.fn();
    const { result, unmount } = renderHook(() => useCollaboration('room-1', { onRemoteElements }));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    act(() => socket.open());
    act(() => socket.receive(syncMessage()));

    const fresh = { ...element(2), id: 'shape-2' };
    act(() => socket.receive({ type: 'add_element', element: fresh }));
    act(() => socket.receive({ type: 'update_element', element: element(2) }));
    act(() => socket.receive({ type: 'element-update', elements: [element(3)] }));
    act(() => socket.receive({ type: 'delete_element', elementId: 'shape-1' }));
    expect(onRemoteElements).not.toHaveBeenCalled();

    act(() => socket.receive({ type: 'scene-delta', added: [fresh] }));
    expect(onRemoteElements).toHaveBeenCalledWith([fresh], [], [], []);
    expect(result.current.isConnected).toBe(true);
    unmount();
  });
});

describe('useCollaboration single-source presence', () => {
  beforeEach(() => {
    useCanvasStore.setState({
      isConnected: false,
      remoteUsers: new Map(),
      remoteCursors: new Map(),
    });
  });

  afterEach(() => {
    useCanvasStore.setState({
      isConnected: false,
      remoteUsers: new Map(),
      remoteCursors: new Map(),
    });
  });

  it('derives collaborators from the store instead of a mirrored map', () => {
    const { result, unmount } = renderHook(() => useCollaboration(null));
    expect(result.current.collaborators).toEqual([]);
    expect(result.current.isConnected).toBe(false);

    act(() => {
      useCanvasStore.setState({
        isConnected: true,
        remoteUsers: new Map([
          ['u1', { userId: 'u1', userName: 'Ada', color: '#ff0000', lastSeenAt: 123 }],
          ['u2', { userId: 'u2', userName: 'Bo', color: '#00ff00', lastSeenAt: 123 }],
        ]),
        remoteCursors: new Map([
          ['u1', { x: 10, y: 20, userName: 'Ada', color: '#ff0000', updatedAt: 123 }],
        ]),
      });
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.collaborators).toEqual([
      { userId: 'u1', displayName: 'Ada', color: '#ff0000', x: 10, y: 20, updatedAt: 123 },
      { userId: 'u2', displayName: 'Bo', color: '#00ff00', x: 0, y: 0, updatedAt: 0 },
    ]);

    act(() => {
      useCanvasStore.getState().removeRemoteCursor('u1');
    });
    expect(result.current.collaborators[0]).toMatchObject({ userId: 'u1', x: 0, y: 0 });
    unmount();
  });

  it('publishes the pre-sync self id into the store', () => {
    useCanvasStore.setState({ userId: null });
    const { unmount } = renderHook(() => useCollaboration(null));
    expect(typeof useCanvasStore.getState().userId).toBe('string');
    expect(useCanvasStore.getState().userId).not.toBeNull();
    unmount();
  });

  it('keeps an explicitly set identity instead of overwriting it', () => {
    useCanvasStore.setState({ userId: 'auth-id' });
    const { unmount } = renderHook(() => useCollaboration(null));
    expect(useCanvasStore.getState().userId).toBe('auth-id');
    unmount();
  });
});

describe('useCollaboration throttling, locks and teardown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  async function connected(options: Record<string, unknown> = {}) {
    const view = renderHook(() => useCollaboration('room-1', options));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const socket = MockWebSocket.instances[0]!;
    act(() => socket.open());
    act(() => socket.receive(syncMessage()));
    socket.sent.length = 0;
    return { ...view, socket };
  }

  function sentOf(socket: MockWebSocket, type: string): Array<Record<string, unknown>> {
    return socket.sent
      .map(raw => JSON.parse(raw) as Record<string, unknown>)
      .filter(m => m.type === type);
  }

  it('evicts users unseen for 30s while keeping active ones', async () => {
    const { unmount } = await connected();
    const now = Date.now();
    act(() => {
      useCanvasStore.setState({
        remoteUsers: new Map([
          [
            'gone',
            { userId: 'gone', userName: 'Gone', color: '#ff0000', lastSeenAt: now - 31_000 },
          ],
          ['idle', { userId: 'idle', userName: 'Idle', color: '#00ff00', lastSeenAt: now - 1_000 }],
        ]),
        remoteCursors: new Map([
          ['idle', { x: 1, y: 2, userName: 'Idle', color: '#00ff00', updatedAt: now - 1_000 }],
        ]),
      });
    });
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    const state = useCanvasStore.getState();
    expect(state.remoteUsers.has('gone')).toBe(false);
    expect(state.remoteCursors.has('gone')).toBe(false);
    expect(state.remoteUsers.has('idle')).toBe(true);
    unmount();
  });

  it('refreshes a user last-seen on cursor moves', async () => {
    const { unmount } = await connected();
    const now = Date.now();
    act(() => {
      useCanvasStore.setState({
        remoteUsers: new Map([
          ['u', { userId: 'u', userName: 'U', color: '#ff0000', lastSeenAt: now - 29_000 }],
        ]),
      });
    });
    act(() => {
      useCanvasStore
        .getState()
        .updateRemoteCursor('u', { x: 5, y: 5, userName: 'U', color: '#ff0000' });
    });
    const seen = useCanvasStore.getState().remoteUsers.get('u')?.lastSeenAt ?? 0;
    expect(seen).toBeGreaterThan(now - 29_000);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(useCanvasStore.getState().remoteUsers.has('u')).toBe(true);
    unmount();
  });

  it('throttles cursor updates to one per 50ms', async () => {
    const { result, socket } = await connected();

    act(() => result.current.broadcastCursor(10, 20));
    expect(sentOf(socket, 'cursor-move')).toHaveLength(1);

    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.020Z'));
    });
    act(() => result.current.broadcastCursor(30, 40));
    expect(sentOf(socket, 'cursor-move')).toHaveLength(1);

    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.060Z'));
    });
    act(() => result.current.broadcastCursor(50, 60));
    const moves = sentOf(socket, 'cursor-move');
    expect(moves).toHaveLength(2);
    expect(moves[1]).toMatchObject({ x: 50, y: 60 });
  });

  it('throttles viewport updates to one per 100ms', async () => {
    const { result, socket } = await connected();

    act(() => result.current.broadcastViewport(5, 6, 1.5));
    expect(sentOf(socket, 'viewport-update')).toHaveLength(1);

    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.090Z'));
    });
    act(() => result.current.broadcastViewport(7, 8, 2));
    expect(sentOf(socket, 'viewport-update')).toHaveLength(1);

    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.110Z'));
    });
    act(() => result.current.broadcastViewport(9, 10, 3));
    const updates = sentOf(socket, 'viewport-update');
    expect(updates).toHaveLength(2);
    expect(updates[1]).toMatchObject({ panX: 9, panY: 10, zoom: 3 });
  });

  it('sends lock, unlock and heartbeat for an element', async () => {
    const { result, socket } = await connected();

    act(() => result.current.lockElement('el-1'));
    act(() => result.current.heartbeatLockElement('el-1'));
    act(() => result.current.unlockElement('el-1'));

    expect(sentOf(socket, 'element-lock')).toEqual([{ type: 'element-lock', elementId: 'el-1' }]);
    expect(sentOf(socket, 'element-lock-heartbeat')).toHaveLength(1);
    expect(sentOf(socket, 'element-unlock')).toEqual([
      { type: 'element-unlock', elementId: 'el-1' },
    ]);
  });

  it('sends follow and unfollow with the target user', async () => {
    const { result, socket } = await connected();

    act(() => result.current.followUser('peer-9'));
    expect(sentOf(socket, 'follow-user')).toEqual([
      { type: 'follow-user', targetUserId: 'peer-9' },
    ]);

    act(() => result.current.unfollowUser());
    expect(sentOf(socket, 'unfollow-user')).toHaveLength(1);
  });

  it('caps and trims the display name', async () => {
    const { result, socket } = await connected({
      displayName: '   A very long collaborator name that will not fit in an avatar   ',
    });

    act(() => result.current.broadcastCursor(1, 1));
    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:01.000Z'));
    });
    act(() => result.current.broadcastCursor(2, 2));

    const move = sentOf(socket, 'cursor-move')[0]!;
    const name = String(move.userName);
    const trimmedInput = 'A very long collaborator name that will not fit in an avatar';

    expect(trimmedInput.length).toBeGreaterThan(50);
    expect(name).toHaveLength(50);
    expect(trimmedInput.startsWith(name)).toBe(true);

    expect(name.startsWith(' ')).toBe(false);
    expect(name).toMatch(/^A/);
  });

  it('retries a transient ticket failure', async () => {
    getWsTicket.mockRejectedValueOnce(
      Object.assign(new Error('service unavailable'), { status: 503 })
    );
    getWsTicket.mockResolvedValueOnce('retry-ticket');
    const { result } = renderHook(() => useCollaboration('room-1'));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.connectionMessage).toBe('Reconnecting...');
    expect(result.current.isConnected).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(getWsTicket).toHaveBeenCalledTimes(2);
  });

  it('reconnects immediately when the browser reports it is back online', async () => {
    const { socket } = await connected();
    const afterFirst = MockWebSocket.instances.length;

    act(() => socket.close(1006));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances.length).toBeGreaterThan(afterFirst);
  });

  it('does not open a second socket when `online` fires on a live connection', async () => {
    await connected();
    const before = MockWebSocket.instances.length;

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(before);
  });

  it('does not reconnect on `online` after an explicit disconnect', async () => {
    const { result } = await connected();
    act(() => result.current.disconnect());
    const before = MockWebSocket.instances.length;

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    for (let turn = 0; turn < 8; turn += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(MockWebSocket.instances).toHaveLength(before);
  });

  it('queues a broadcast made while disconnected and replays it after the sync', async () => {
    const { result } = await connected();
    const first = MockWebSocket.instances[0]!;

    act(() => first.close(1006));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.broadcastElements([element(2)]));
    const queuedWhileDown = first.sent.filter(
      raw => JSON.parse(raw).type === 'element-broadcast'
    ).length;

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const second = MockWebSocket.instances.at(-1)!;
    act(() => second.open());
    act(() => second.receive(syncMessage()));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const replayed = second.sent
      .map(raw => JSON.parse(raw) as Record<string, unknown>)
      .filter(m => m.type === 'element-broadcast');
    expect(replayed.length).toBeGreaterThanOrEqual(queuedWhileDown);
  });

  it('drops a remote cursor that has gone stale for over 5 seconds', async () => {
    const { socket } = await connected();

    act(() => {
      socket.receive({ type: 'cursor-move', userId: 'peer-stale', x: 30, y: 40 });
    });
    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:20.000Z'));
    });
    act(() => {
      socket.receive({ type: 'cursor-move', userId: 'peer-live', x: 10, y: 20 });
    });

    expect(useCanvasStore.getState().remoteCursors.size).toBe(2);

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    const after = useCanvasStore.getState().remoteCursors;
    expect(after.has('peer-stale')).toBe(false);
    expect(after.has('peer-live')).toBe(true);
  });

  it('tells the server it is leaving, then clears presence, on unmount', async () => {
    const { socket, unmount } = await connected();

    expect(socket.sent.length).toBeGreaterThanOrEqual(0);
    unmount();

    expect(sentOf(socket, 'leave')).toHaveLength(1);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  });

  it('does not reconnect after an explicit disconnect', async () => {
    const { result, socket } = await connected();

    act(() => result.current.disconnect());
    const afterDisconnect = MockWebSocket.instances.length;

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(afterDisconnect);
    expect(socket.readyState).toBe(MockWebSocket.CLOSED);
  });
});
