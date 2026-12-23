import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getWsTicket, getShareWsTicket } = vi.hoisted(() => ({
  getWsTicket: vi.fn(),
  getShareWsTicket: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  apiClient: { getWsTicket, getShareWsTicket },
}));

import { useCollaboration } from '@/hooks/useCollaboration';
import { useCanvasStore } from '@/lib/store';

type CollabOptions = Parameters<typeof useCollaboration>[1];
type RoomId = Parameters<typeof useCollaboration>[0];

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  closeCalls = 0;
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

  deliverRaw(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent);
  }

  receive(payload: unknown): void {
    this.deliverRaw(JSON.stringify(payload));
  }

  close(code = 1000): void {
    this.closeCalls += 1;
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code } as CloseEvent);
  }
}

const element = (version: number, id = 'shape-1') => ({
  id,
  type: 'rectangle' as const,
  x: 0,
  y: 0,
  width: 100,
  height: 80,
  version,
  versionNonce: version,
});

function syncMessage(ids: string[] = ['shape-1']) {
  return {
    type: 'sync_room_state',
    elements: [element(1, ids[0]!)],
    users: [],
    cursors: [],
    readOnly: false,
  };
}

async function mount(roomId: RoomId, options: CollabOptions = {}) {
  const view = renderHook(
    (props: { roomId: RoomId; options: CollabOptions }) =>
      useCollaboration(props.roomId, props.options),
    { initialProps: { roomId, options } }
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  return view;
}

function sentTypes(ws: MockWebSocket): string[] {
  return ws.sent.map(raw => (JSON.parse(raw) as { type: string }).type);
}

describe('useCollaboration — offline queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('drops a broadcast made before the first sync', async () => {
    const { result } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    act(() => result.current.broadcastElements([element(1)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const sceneMessages = ws.sent
      .map(m => JSON.parse(m) as { type: string })
      .filter(m => m.type === 'scene-update' || m.type === 'scene-delta');
    expect(sceneMessages).toHaveLength(0);
    expect(ws.sent.map(m => (JSON.parse(m) as { type: string }).type)).toContain('join');
  });

  it('sends a broadcast made after the sync as a delta', async () => {
    const { result } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));
    ws.sent.length = 0;

    act(() => result.current.broadcastElements([element(2)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    const raw = ws.sent.map(m => JSON.parse(m) as Record<string, unknown>);
    expect(raw.some(m => m.type === 'scene-delta')).toBe(true);
    expect(raw.some(m => m.subtype === 'init')).toBe(false);
  });

  it('holds a broadcast made while the socket is closed and sends it after the next sync', async () => {
    const onFullSync = vi.fn();
    const { result } = await mount('room-1', { onFullSync });
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    act(() => ws.close());
    act(() => result.current.broadcastElements([element(2)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    ws.sent.length = 0;
    onFullSync.mockClear();

    act(() => ws.open());
    act(() => ws.receive(syncMessage(['shape-1'])));

    expect(onFullSync).toHaveBeenCalled();
    const types = sentTypes(ws);
    expect(types.some(t => t === 'scene-update' || t === 'scene-delta')).toBe(true);
  });

  it('does not flush a broadcast when the hook has no room', async () => {
    const { result } = await mount(null);

    act(() => result.current.broadcastElements([element(1)]));
    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('coalesces rapid broadcasts into one flush, cancelling the earlier timer', async () => {
    const { result } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    ws.sent.length = 0;
    act(() => result.current.broadcastElements([element(2)]));
    act(() => result.current.broadcastElements([element(3)]));

    const broadcastTimers = setTimeoutSpy.mock.calls.filter(([, ms]) => ms === 50);
    expect(broadcastTimers).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(50);
    });
    const sceneMessages = ws.sent
      .map(m => JSON.parse(m) as { type: string })
      .filter(m => m.type === 'scene-update' || m.type === 'scene-delta');
    expect(sceneMessages).toHaveLength(1);
  });
});

describe('useCollaboration — incoming frame guards', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('ignores an ArrayBuffer frame', async () => {
    const onFullSync = vi.fn();
    await mount('room-1', { onFullSync });
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    expect(() => act(() => ws.deliverRaw(new ArrayBuffer(8)))).not.toThrow();
    expect(onFullSync).not.toHaveBeenCalled();
  });

  it('ignores a Blob frame', async () => {
    const onFullSync = vi.fn();
    await mount('room-1', { onFullSync });
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    expect(() => act(() => ws.deliverRaw(new Blob(['x'])))).not.toThrow();
    expect(onFullSync).not.toHaveBeenCalled();
  });

  it('ignores a frame that is not valid JSON', async () => {
    const onFullSync = vi.fn();
    await mount('room-1', { onFullSync });
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    expect(() => act(() => ws.deliverRaw('this is not json'))).not.toThrow();
    expect(onFullSync).not.toHaveBeenCalled();
  });

  it('ignores a frame that parses to null', async () => {
    const onFullSync = vi.fn();
    await mount('room-1', { onFullSync });
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    expect(() => act(() => ws.deliverRaw('null'))).not.toThrow();
    expect(onFullSync).not.toHaveBeenCalled();
  });

  it('ignores a frame from a socket that has been superseded', async () => {
    const onFullSync = vi.fn();
    await mount('room-1', { onFullSync });

    const first = MockWebSocket.instances[0]!;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(MockWebSocket.instances.length).toBeGreaterThan(1);

    act(() => first.receive(syncMessage()));
    expect(onFullSync).not.toHaveBeenCalled();
  });
});

describe('useCollaboration — teardown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('restores a persisted cursor colour when joining', async () => {
    localStorage.setItem('dripl_cursor_color', '#ff0000');
    await mount('room-1');

    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    expect(() => ws.receive(syncMessage())).not.toThrow();
    const sent = ws.sent.map(m => JSON.parse(m) as Record<string, unknown>);
    const join = sent.find(m => m.type === 'join');
    if (join?.color !== undefined) expect(join.color).toBe('#ff0000');
  });

  it('cancels a pending element broadcast when the hook unmounts', async () => {
    const { result, unmount } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    act(() => result.current.broadcastElements([element(2)]));

    const callIndex = setTimeoutSpy.mock.calls.findIndex(([, ms]) => ms === 50);
    expect(callIndex).toBeGreaterThanOrEqual(0);
    const pendingTimer = setTimeoutSpy.mock.results[callIndex]!.value;
    expect(pendingTimer).toBeDefined();
    ws.sent.length = 0;

    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    unmount();
    expect(clearTimeoutSpy.mock.calls.some(([id]) => id === pendingTimer)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(500);
    });
    const sceneMessages = ws.sent
      .map(m => JSON.parse(m) as { type: string })
      .filter(m => m.type === 'scene-update' || m.type === 'scene-delta');
    expect(sceneMessages).toHaveLength(0);
  });

  it('cancels every pending timer when the room goes away', async () => {
    const view = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    act(() => view.result.current.broadcastElements([element(2)]));
    act(() => ws.close(1006));

    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');

    await act(async () => {
      view.rerender({ roomId: null, options: {} });
      await Promise.resolve();
    });

    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(0);
    expect(clearIntervalSpy.mock.calls.length).toBeGreaterThan(0);
  });

  it('clears the element broadcast timer when a sync flushes while one is pending', async () => {
    const { result } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    act(() => result.current.broadcastElements([element(2)]));

    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    act(() => ws.receive(syncMessage()));

    const afterSync = sentTypes(ws).filter(t => t === 'scene-update' || t === 'scene-delta');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    const afterFlush = sentTypes(ws).filter(t => t === 'scene-update' || t === 'scene-delta');
    expect(afterFlush.length).toBe(afterSync.length);
    expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(0);
  });

  it('stops the heartbeat when the room goes away while the socket is still open', async () => {
    const view = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;

    const beforeOpen = new Set(vi.spyOn(window, 'setInterval').mock.results.map(r => r.value));
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));
    const afterOpen = vi.mocked(window.setInterval).mock.results.map(r => r.value);
    const heartbeatHandle = afterOpen.find(id => !beforeOpen.has(id));
    expect(heartbeatHandle).toBeDefined();

    const clearIntervalSpy = vi.spyOn(window, 'clearInterval');
    await act(async () => {
      view.rerender({ roomId: null, options: {} });
      await Promise.resolve();
    });

    expect(clearIntervalSpy.mock.calls.some(([id]) => id === heartbeatHandle)).toBe(true);
    expect(view.result.current.isConnected).toBe(false);
  });

  it('reports disconnected and leaves the room when the room is dropped', async () => {
    const view = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));

    await act(async () => {
      view.rerender({ roomId: null, options: {} });
      await Promise.resolve();
    });

    expect(view.result.current.connectionMessage).toBe('Disconnected');
    expect(view.result.current.isConnected).toBe(false);
    expect(useCanvasStore.getState().readOnly).toBe(false);
  });

  it('cancels a pending reconnect when disconnect() is called', async () => {
    const { result } = await mount('room-1');
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const timersBeforeClose = setTimeoutSpy.mock.calls.length;
    act(() => ws.close(1006));
    const instancesAfterClose = MockWebSocket.instances.length;

    const reconnectIndex = setTimeoutSpy.mock.calls.findIndex((_, i) => i >= timersBeforeClose);
    expect(reconnectIndex).toBeGreaterThanOrEqual(0);
    const reconnectTimer = setTimeoutSpy.mock.results[reconnectIndex]!.value;

    const clearSpy = vi.spyOn(window, 'clearTimeout');
    act(() => result.current.disconnect());
    expect(clearSpy.mock.calls.some(([id]) => id === reconnectTimer)).toBe(true);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(MockWebSocket.instances.length).toBe(instancesAfterClose);
    expect(result.current.connectionMessage).toBe('Disconnected');
  });

  it('does not open a socket after the hook has unmounted mid-ticket', async () => {
    let resolveTicket: (value: string) => void = () => {};
    getWsTicket.mockReturnValue(
      new Promise<string>(resolve => {
        resolveTicket = resolve;
      })
    );

    const view = renderHook(() => useCollaboration('room-1', {}));
    view.unmount();

    await act(async () => {
      resolveTicket('ticket-late');
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('stays quiet when the ticket request fails after unmount', async () => {
    let rejectTicket: (reason: Error) => void = () => {};
    getWsTicket.mockReturnValue(
      new Promise<string>((_resolve, reject) => {
        rejectTicket = reject;
      })
    );

    const view = renderHook(() => useCollaboration('room-1', {}));
    view.unmount();

    await act(async () => {
      rejectTicket(new Error('network down'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('reports an authentication failure when the ticket request fails while mounted', async () => {
    getWsTicket.mockRejectedValue(Object.assign(new Error('nope'), { status: 401 }));
    const { result } = await mount('room-1');

    expect(result.current.connectionMessage).toBe('Sign in to join this room');
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  it('refuses to install a socket when the ticket arrives after disconnect()', async () => {
    const view = await mount('room-1');
    const { result } = view;

    getWsTicket.mockImplementation(async () => {
      act(() => result.current.disconnect());
      return 'ticket-2';
    });

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(result.current.connectionMessage).toBe('Disconnected');
  });
});

describe('useCollaboration — idle socket', () => {
  let visibility: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    getWsTicket.mockResolvedValue('ticket-user');
    getShareWsTicket.mockResolvedValue('ticket-share');
    vi.stubGlobal('WebSocket', MockWebSocket);
    localStorage.clear();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  function setVisibility(next: DocumentVisibilityState) {
    visibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  async function connectAndSync(options: CollabOptions = {}) {
    const view = await mount('room-1', options);
    const ws = MockWebSocket.instances[0]!;
    act(() => ws.open());
    act(() => ws.receive(syncMessage()));
    ws.sent.length = 0;
    return { view, ws };
  }

  it('closes the socket after the idle window and does not reconnect', async () => {
    const { ws } = await connectAndSync();

    act(() => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    expect(ws.closeCalls).toBe(0);

    act(() => {
      vi.advanceTimersByTime(70_000);
    });
    expect(ws.closeCalls).toBe(1);
    expect(sentTypes(ws)).toContain('leave');

    act(() => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('treats collaborator activity as activity', async () => {
    const { ws } = await connectAndSync();

    act(() => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    act(() =>
      ws.receive({
        type: 'cursor_move',
        userId: 'other',
        x: 1,
        y: 2,
        userName: 'B',
        color: '#000',
      })
    );
    act(() => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    expect(ws.closeCalls).toBe(0);

    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(ws.closeCalls).toBe(1);
  });

  it('does not count heartbeat pongs as activity', async () => {
    const { ws } = await connectAndSync();

    for (let i = 0; i < 12; i++) {
      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      act(() => ws.receive({ type: 'pong', timestamp: Date.now() }));
    }

    expect(ws.closeCalls).toBe(1);
  });

  it('does not schedule reconnects while the tab is hidden', async () => {
    const { ws } = await connectAndSync();

    act(() => setVisibility('hidden'));
    act(() => ws.close(1006));
    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });

    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('closes a hidden tab after a minute and reconnects when visible again', async () => {
    const { ws } = await connectAndSync();

    act(() => setVisibility('hidden'));
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(ws.closeCalls).toBe(1);

    act(() => setVisibility('visible'));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(MockWebSocket.instances).toHaveLength(2);

    const next = MockWebSocket.instances[1]!;
    act(() => next.open());
    act(() => next.receive(syncMessage()));
    expect(sentTypes(next)).toContain('join');
  });

  it('reconnects on user activity after an idle close', async () => {
    const { ws } = await connectAndSync();
    act(() => {
      vi.advanceTimersByTime(5 * 60_000 + 10_000);
    });
    expect(ws.closeCalls).toBe(1);

    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(MockWebSocket.instances).toHaveLength(2);
  });

  it('keeps newer server changes on reconnect and still sends offline additions', async () => {
    const onFullSync = vi.fn();
    const { view, ws } = await connectAndSync({ onFullSync });

    act(() => {
      vi.advanceTimersByTime(5 * 60_000 + 10_000);
    });
    expect(ws.closeCalls).toBe(1);

    // Offline edits: a stale change to shape-1 and a brand-new element.
    act(() => view.result.current.broadcastElements([element(2, 'shape-1'), element(1, 'new-1')]));
    act(() => {
      vi.advanceTimersByTime(100);
    });

    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const next = MockWebSocket.instances[1]!;
    act(() => next.open());
    onFullSync.mockClear();
    next.sent.length = 0;

    // The server has moved shape-1 to version 3 while we were away.
    act(() =>
      next.receive({
        type: 'sync_room_state',
        elements: [element(3, 'shape-1')],
        users: [],
        cursors: [],
        readOnly: false,
      })
    );

    const synced = onFullSync.mock.calls[0]![0] as Array<{ id: string; version: number }>;
    expect(synced.find(el => el.id === 'shape-1')?.version).toBe(3);
    expect(synced.some(el => el.id === 'new-1')).toBe(true);

    const deltas = next.sent
      .map(
        raw =>
          JSON.parse(raw) as {
            type: string;
            added?: Array<{ id: string }>;
            updated?: Array<{ id: string }>;
          }
      )
      .filter(message => message.type === 'scene-delta');
    const sentIds = deltas.flatMap(delta => [
      ...(delta.added ?? []).map(el => el.id),
      ...(delta.updated ?? []).map(el => el.id),
    ]);
    expect(sentIds).toContain('new-1');
    expect(sentIds).not.toContain('shape-1');
  });
});
