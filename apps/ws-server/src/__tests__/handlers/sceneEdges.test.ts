import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { DriplElement } from '@dripl/common';
import { MAX_SCENE_ELEMENTS } from '@dripl/common';

const dbMock = vi.hoisted(() => ({
  file: { findFirst: vi.fn(), findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
  canvasRoom: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock, loadStoredTokenVersion: async () => 0 }));

vi.mock('@/broadcast', async importOriginal => {
  const actual = await importOriginal<typeof import('../../broadcast')>();
  return { ...actual, broadcast: vi.fn(), send: vi.fn() };
});
vi.mock('../../redis', async importOriginal => {
  const actual = await importOriginal<typeof import('../../redis')>();
  return { ...actual, isRedisAvailable: () => false, publishToRoom: vi.fn(async () => undefined) };
});

import { broadcast, send } from '../../broadcast';
import { getOrCreateRoom, rooms, saveTimeouts } from '../../rooms';
import { sceneDeltaHandler, sceneUpdateHandler, updateElementHandler } from '../../handlers/scene';
import type { HandlerCtx } from '../../handlers/types';
import { createConnectionSession } from '../../session';
import { fixtureUserTicket } from '../fixtureUserTicket';

const mockedBroadcast = vi.mocked(broadcast);
const mockedSend = vi.mocked(send);

const el = (id: string, version = 1) =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    version,
    versionNonce: version,
  }) as unknown as DriplElement;

function makeCtx(): HandlerCtx {
  const room = getOrCreateRoom('scene-edge');
  return {
    ws: { readyState: 1 } as unknown as WebSocket,
    user: {
      userId: 'u',
      displayName: 'U',
      color: '#000',
      ws: { readyState: 1 } as unknown as WebSocket,
      isAlive: true,
    },
    userId: 'u',
    roomId: room.roomId,
    room,
    logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn(), info: vi.fn() },
    rejectReadOnlyMutation: () => false,
  };
}

function sentMessages(): Array<Record<string, unknown>> {
  return mockedSend.mock.calls.map(call => call[1] as Record<string, unknown>);
}

describe('scene handler edge guards', () => {
  beforeEach(() => {
    rooms.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    for (const timeout of saveTimeouts.values()) clearTimeout(timeout);
    saveTimeouts.clear();
  });

  it('reports capacity for an update to a new id in a full scene', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < MAX_SCENE_ELEMENTS; i++) {
      ctx.room.elements.set(`full-${i}`, el(`full-${i}`));
    }
    await updateElementHandler.apply(
      { type: 'update_element', element: el('ghost') } as never,
      ctx
    );
    expect(ctx.room.elements.has('ghost')).toBe(false);
    expect(sentMessages()).toEqual([
      { type: 'error', message: `Scene is at capacity (${MAX_SCENE_ELEMENTS} elements max)` },
    ]);
    expect(mockedBroadcast).not.toHaveBeenCalled();
  });

  it('ignores a scene-update whose elements field is not an array', async () => {
    const ctx = makeCtx();
    expect(() =>
      sceneUpdateHandler.apply(
        { type: 'scene-update', subtype: 'update', elements: 'nope' } as never,
        ctx
      )
    ).not.toThrow();
    expect(ctx.room.elements.size).toBe(0);
    expect(ctx.room.dirty).toBe(false);
  });

  it('ignores a scene-delta whose added field is not an array', async () => {
    const ctx = makeCtx();
    expect(() =>
      sceneDeltaHandler.apply({ type: 'scene-delta', added: 'nope' } as never, ctx)
    ).not.toThrow();
    expect(ctx.room.elements.size).toBe(0);
    expect(ctx.room.dirty).toBe(false);
    expect(mockedBroadcast).not.toHaveBeenCalled();
  });

  it('acks a replayed scene-delta without re-applying it', async () => {
    const ctx = makeCtx();
    const message = {
      type: 'scene-delta' as const,
      added: [el('a')],
      clientMsgId: 'delta-1',
    };
    await sceneDeltaHandler.apply(message as never, ctx);
    expect(ctx.room.recentMsgIds.has('delta-1')).toBe(true);
    mockedBroadcast.mockClear();
    mockedSend.mockClear();

    await sceneDeltaHandler.apply(message as never, ctx);

    expect(mockedBroadcast).not.toHaveBeenCalled();
    expect(sentMessages()).toEqual([
      { type: 'pong', timestamp: expect.any(Number) },
      { type: 'scene-ack', clientMsgId: 'delta-1', complete: false },
    ]);
    expect(ctx.room.mutationVersion).toBe(1);
  });

  it('advertises acknowledgements in the join snapshot before receiving a scene-delta', async () => {
    const ctx = makeCtx();
    ctx.room.loadedFromDb = true;
    dbMock.file.findFirst.mockResolvedValueOnce(null);
    dbMock.canvasRoom.findUnique.mockResolvedValueOnce({
      ownerId: ctx.userId,
      isPublic: false,
      members: [],
    });
    const session = createConnectionSession({
      ws: ctx.ws,
      principal: fixtureUserTicket(ctx.userId),
      authUserId: ctx.userId,
      onFanOut: vi.fn(),
    });

    try {
      await session.join({ type: 'join', roomId: ctx.roomId, displayName: 'Editor' });
      expect(sentMessages()[0]).toMatchObject({
        type: 'sync_room_state',
        roomId: ctx.roomId,
        protocolEpoch: 2,
        sceneAck: true,
      });

      const added = [el('created-by-editor')];
      await sceneDeltaHandler.apply(
        { type: 'scene-delta', added, clientMsgId: 'edit-1' } as never,
        session.handlerCtx(ctx.room, ctx.userId)
      );
      expect(mockedSend).toHaveBeenLastCalledWith(ctx.ws, {
        type: 'scene-ack',
        clientMsgId: 'edit-1',
        complete: true,
        delta: { type: 'scene-delta', added },
      });
    } finally {
      session.dispose();
    }
  });

  it('records the clientMsgId of a stale batch and reports that nothing applied', async () => {
    const ctx = makeCtx();
    ctx.room.elements.set('a', el('a', 9));
    const stale = {
      type: 'scene-delta' as const,
      updated: [el('a', 1)],
      clientMsgId: 'delta-stale',
    };
    await sceneDeltaHandler.apply(stale as never, ctx);
    expect(ctx.room.recentMsgIds.has('delta-stale')).toBe(true);
    expect(ctx.room.mutationVersion).toBe(0);
    expect(sentMessages()).toEqual([
      { type: 'scene-ack', clientMsgId: 'delta-stale', complete: false },
    ]);
  });
});
