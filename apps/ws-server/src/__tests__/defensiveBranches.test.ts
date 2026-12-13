import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

const dbMock = vi.hoisted(() => ({
  file: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
  canvasRoom: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock }));

import {
  getOrCreateRoom,
  loadRoomElements,
  rooms,
  saveRoomElements,
  saveTimeouts,
  scheduleSave,
} from '../rooms';
import { applyRemoteSceneMessage } from '../sceneCommit';
import { wouldExceedSceneCapacity } from '../sceneMutation';
import type { RoomState } from '../types';

const rect = (id: string, version = 1) =>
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

const T1 = new Date('2026-01-01T00:00:01.000Z');

function clearSaveTimers(): void {
  for (const timeout of saveTimeouts.values()) clearTimeout(timeout);
  saveTimeouts.clear();
}

describe('capacity accounting ignores entries that are not elements', () => {
  beforeEach(() => {
    rooms.clear();
    clearSaveTimers();
    vi.clearAllMocks();
  });

  afterEach(clearSaveTimers);

  it('does not count nulls, primitives, arrays, or id-less objects as new ids', () => {
    const room = getOrCreateRoom('cap-junk');
    expect(
      wouldExceedSceneCapacity(room, [
        null,
        undefined,
        42,
        'string',
        [],
        {},
        { id: 42 },
        { noId: true },
        rect('real'),
      ])
    ).toBe(false);
  });

  it('counts one id repeated across a batch exactly once', () => {
    const room = getOrCreateRoom('cap-repeat');
    const batch = Array.from({ length: 50 }, () => rect('same-id'));
    expect(wouldExceedSceneCapacity(room, batch)).toBe(false);
    expect(applyRemoteSceneMessage(room, { type: 'scene-delta', added: batch }).changed).toBe(
      true
    );
    expect(room.elements.size).toBe(1);
  });
});

describe('remote add path', () => {
  beforeEach(() => {
    rooms.clear();
    clearSaveTimers();
    vi.clearAllMocks();
  });

  afterEach(clearSaveTimers);

  it('applies a peer add, marks the room, and schedules the save', () => {
    const room = getOrCreateRoom('remote-add-ok') as RoomState;
    expect(
      applyRemoteSceneMessage(room, { type: 'add_element', element: rect('from-peer') }).changed
    ).toBe(true);
    expect(room.elements.has('from-peer')).toBe(true);
    expect(room.dirty).toBe(true);
    expect(room.mutationVersion).toBe(1);
    expect(saveTimeouts.has('remote-add-ok')).toBe(true);
  });

  it('applies a peer update the same way', () => {
    const room = getOrCreateRoom('remote-update-ok') as RoomState;
    room.elements.set('a', rect('a', 1));
    expect(
      applyRemoteSceneMessage(room, { type: 'update_element', element: rect('a', 2) }).changed
    ).toBe(true);
    expect(room.elements.get('a')?.version).toBe(2);
    expect(room.dirty).toBe(true);
  });

  it('works on a room built without a tombstone map', () => {
    const room = {
      roomId: 'no-tombstones',
      elements: new Map<string, DriplElement>(),
      users: new Map(),
      cursors: new Map(),
      loadedFromDb: true,
      saving: false,
      dirty: false,
      mutationVersion: 0,
      recentMsgIds: new Set<string>(),
      elementLocks: new Map(),
      following: new Map(),
      viewports: new Map(),
    } as unknown as RoomState;
    expect(
      applyRemoteSceneMessage(room, { type: 'add_element', element: rect('a') }).changed
    ).toBe(true);
    expect(room.tombstones).toBeInstanceOf(Map);
  });
});

describe('the load-time scene envelope', () => {
  beforeEach(() => {
    rooms.clear();
    vi.clearAllMocks();
    dbMock.canvasRoom.findUnique.mockResolvedValue(null);
    dbMock.file.updateManyAndReturn.mockResolvedValue([{ updatedAt: T1 }]);
  });

  async function envelopeSeenBySave(roomId: string): Promise<Record<string, unknown>> {
    const room = getOrCreateRoom(roomId);
    room.elements.set('marker', rect('marker'));
    await saveRoomElements(roomId, room.elements);
    const call = dbMock.file.updateManyAndReturn.mock.calls[0];
    if (!call) throw new Error('nothing was written');
    return JSON.parse((call[0] as { data: { content: string } }).data.content) as Record<
      string,
      unknown
    >;
  }

  it('is absent when the stored scene has none', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: JSON.stringify({ elements: [] }),
      updatedAt: T1,
    });
    const room = getOrCreateRoom('meta-none');
    await loadRoomElements('meta-none');
    expect(room.storedMetadata).toEqual({});
    expect(await envelopeSeenBySave('meta-none')).toEqual({
      elements: [expect.objectContaining({ id: 'marker' })],
    });
  });

  it('is carried through to the next save when present', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: JSON.stringify({
        elements: [],
        encryptedPayload: { iv: 'iv', data: 'cipher' },
        encryptedAt: '2026-01-01T00:00:00.000Z',
      }),
      updatedAt: T1,
    });
    await loadRoomElements('meta-some');
    expect(await envelopeSeenBySave('meta-some')).toMatchObject({
      encryptedPayload: { iv: 'iv', data: 'cipher' },
      encryptedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('reads a malformed envelope as absent rather than as a load failure', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: JSON.stringify({
        elements: [],
        encryptedPayload: { nope: true },
        appState: ['not', 'an', 'object'],
      }),
      updatedAt: T1,
    });
    const room = getOrCreateRoom('meta-malformed');
    expect((await loadRoomElements('meta-malformed')).size).toBe(0);
    expect(room.storedMetadata).toEqual({});
  });

  it('accepts a flat {iv, data} envelope as well as the nested one', async () => {
    dbMock.file.findUnique.mockResolvedValue({
      content: JSON.stringify({ elements: [], iv: 'flat-iv', data: 'flat-data' }),
      updatedAt: T1,
    });
    await loadRoomElements('meta-flat');
    expect(await envelopeSeenBySave('meta-flat')).toMatchObject({
      encryptedPayload: { iv: 'flat-iv', data: 'flat-data' },
    });
  });
});

describe('a stale debounce handle on an already-clean room', () => {
  beforeEach(() => {
    rooms.clear();
    clearSaveTimers();
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    clearSaveTimers();
  });

  it('drops the handle without writing', async () => {
    const room = getOrCreateRoom('clean-debounce');
    room.recordType = 'file';
    room.dirty = false;
    scheduleSave('clean-debounce');

    await vi.advanceTimersByTimeAsync(10_000);

    expect(dbMock.file.updateManyAndReturn).not.toHaveBeenCalled();
    expect(dbMock.canvasRoom.updateManyAndReturn).not.toHaveBeenCalled();
    expect(saveTimeouts.has('clean-debounce')).toBe(false);
  });
});
