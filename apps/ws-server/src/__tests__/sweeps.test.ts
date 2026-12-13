import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';

const dbMock = vi.hoisted(() => ({
  file: { findFirst: vi.fn(), findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
  canvasRoom: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock }));

const broadcastMock = vi.hoisted(() => vi.fn());
vi.mock('../broadcast', () => ({ broadcast: broadcastMock, send: vi.fn() }));

const unsubscribeMock = vi.hoisted(() => vi.fn());
vi.mock('../redis', async importOriginal => {
  const actual = await importOriginal<typeof import('../redis')>();
  return { ...actual, isRedisAvailable: () => false, unsubscribeFromRoom: unsubscribeMock };
});

import {
  rooms,
  roomLastEmptyAt,
  userToRoomMap,
  wsToRoomMap,
  getOrCreateRoom,
  MAX_EMPTY_ROOM_TTL_MS,
} from '../rooms';
import { runAuthorizationSweep, runPeriodicSave, runReconciliation } from '../lifecycle';
import { releaseRoom } from '../roomOwnership';

const el = (id: string) =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
  }) as never;

function makeWs(): WebSocket {
  return {
    readyState: 1,
    ping: vi.fn(),
    terminate: vi.fn(),
    close: vi.fn(),
  } as unknown as WebSocket;
}

const T0 = new Date('2026-01-01T00:00:00.000Z');
const T1 = new Date('2026-01-01T00:00:01.000Z');
const T2 = new Date('2026-01-01T00:00:02.000Z');

function fencedRoom(roomId: string, dirty = true, watched = true) {
  const room = getOrCreateRoom(roomId);
  room.recordType = 'file';
  room.lastPersistedUpdatedAt = T0;
  room.dirty = dirty;
  if (watched) {
    room.users.set('watcher', {
      userId: 'watcher',
      displayName: 'w',
      color: '#000',
      ws: makeWs(),
      isAlive: true,
    });
  }
  return room;
}

describe('sweep failure paths', () => {
  beforeEach(() => {
    rooms.clear();
    roomLastEmptyAt.clear();
    userToRoomMap.clear();
    wsToRoomMap.clear();
    vi.clearAllMocks();
    dbMock.file.findUnique.mockResolvedValue(null);
    dbMock.canvasRoom.findUnique.mockResolvedValue(null);
    dbMock.file.updateManyAndReturn.mockResolvedValue([{ updatedAt: new Date() }]);
    dbMock.canvasRoom.updateManyAndReturn.mockResolvedValue([{ updatedAt: new Date() }]);
  });

  describe('runAuthorizationSweep', () => {
    it('keeps sweeping after one connection revalidation rejects', async () => {
      const broken = makeWs();
      const revoked = makeWs();
      const stillValid = makeWs();
      const room = getOrCreateRoom('sweep-authz');
      room.users.set('broken', {
        userId: 'broken',
        displayName: 'b',
        color: '#000',
        ws: broken,
        isAlive: true,
        revalidate: async () => {
          throw new Error('database unreachable');
        },
      });
      room.users.set('revoked', {
        userId: 'revoked',
        displayName: 'r',
        color: '#000',
        ws: revoked,
        isAlive: true,
        revalidate: async () => false,
      });
      room.users.set('valid', {
        userId: 'valid',
        displayName: 'v',
        color: '#000',
        ws: stillValid,
        isAlive: true,
        revalidate: async () => true,
      });

      runAuthorizationSweep();

      await vi.waitFor(() => {
        expect(revoked.close).toHaveBeenCalledWith(4003, 'Room access revoked');
      });
      expect(stillValid.close).not.toHaveBeenCalled();

      expect(broken.close).not.toHaveBeenCalled();
    });

    it('still enforces a revocation that arrives after an earlier check failed', async () => {
      const flaky = makeWs();
      const room = getOrCreateRoom('sweep-authz-recovery');
      let attempt = 0;
      room.users.set('flaky', {
        userId: 'flaky',
        displayName: 'f',
        color: '#000',
        ws: flaky,
        isAlive: true,
        revalidate: async () => {
          attempt += 1;
          if (attempt === 1) throw new Error('database unreachable');
          return false;
        },
      });

      runAuthorizationSweep();
      await vi.waitFor(() => expect(attempt).toBe(1));
      expect(flaky.close).not.toHaveBeenCalled();

      runAuthorizationSweep();
      await vi.waitFor(() => {
        expect(flaky.close).toHaveBeenCalledWith(4003, 'Room access revoked');
      });
    });

    it('does not close a socket that is already closing', async () => {
      const closing = {
        readyState: 2,
        close: vi.fn(),
        terminate: vi.fn(),
        ping: vi.fn(),
      } as unknown as WebSocket;
      const room = getOrCreateRoom('sweep-authz-closing');
      room.users.set('u', {
        userId: 'u',
        displayName: 'u',
        color: '#000',
        ws: closing,
        isAlive: true,
        revalidate: async () => false,
      });
      runAuthorizationSweep();
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(closing.close).not.toHaveBeenCalled();
    });
  });

  describe('runPeriodicSave', () => {
    it('persists an expired idle room before collecting it', async () => {
      const room = fencedRoom('expired-dirty', true, false);
      room.elements.set('x', el('x'));
      roomLastEmptyAt.set('expired-dirty', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);

      await runPeriodicSave();

      expect(dbMock.file.updateManyAndReturn).toHaveBeenCalled();
      expect(room.dirty).toBe(false);
      expect(rooms.has('expired-dirty')).toBe(false);
    });

    it('keeps an expired room whose final save failed, for a later retry', async () => {
      dbMock.file.updateManyAndReturn.mockResolvedValue([]);
      dbMock.file.findUnique.mockResolvedValue(null);
      dbMock.canvasRoom.findUnique.mockResolvedValue(null);
      const room = fencedRoom('expired-failed', true, false);
      room.elements.set('x', el('x'));
      roomLastEmptyAt.set('expired-failed', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);

      await runPeriodicSave();

      expect(rooms.has('expired-failed')).toBe(true);
      expect(room.dirty).toBe(true);
    });

    it('leaves an expired room alone while a write is in flight', async () => {
      const room = fencedRoom('expired-busy', true, false);
      room.saving = true;
      roomLastEmptyAt.set('expired-busy', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);

      await runPeriodicSave();

      expect(rooms.has('expired-busy')).toBe(true);
    });

    it('leaves an expired room that someone rejoined mid-tick', async () => {
      const room = fencedRoom('expired-rejoined', true, false);
      roomLastEmptyAt.set('expired-rejoined', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);
      room.users.set('back', {
        userId: 'back',
        displayName: 'b',
        color: '#000',
        ws: makeWs(),
        isAlive: true,
      });

      await runPeriodicSave();

      expect(rooms.has('expired-rejoined')).toBe(true);
      expect(roomLastEmptyAt.has('expired-rejoined')).toBe(false);
    });

    it('does not release a lease for a room it did not collect', async () => {
      const releaseSpy = vi.spyOn(await import('../roomOwnership'), 'releaseRoom');
      const room = fencedRoom('gc-release', false, false);
      room.saving = true;
      roomLastEmptyAt.set('gc-release', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);

      await runPeriodicSave();

      expect(rooms.has('gc-release')).toBe(true);
      expect(room.saving).toBe(true);
      expect(releaseSpy).not.toHaveBeenCalled();
      releaseSpy.mockRestore();
    });

    it('hands the lease back when it does collect the room', async () => {
      const releaseSpy = vi.spyOn(await import('../roomOwnership'), 'releaseRoom');
      const room = fencedRoom('gc-released', false, false);
      roomLastEmptyAt.set('gc-released', Date.now() - MAX_EMPTY_ROOM_TTL_MS - 1_000);

      await runPeriodicSave();

      expect(rooms.has('gc-released')).toBe(false);
      expect(room.users.size).toBe(0);
      expect(room.dirty).toBe(false);
      expect(roomLastEmptyAt.has('gc-released')).toBe(false);
      expect(releaseSpy).toHaveBeenCalledWith('gc-released');
      releaseSpy.mockRestore();
    });
  });

  describe('runReconciliation', () => {
    it('verifies a canvas room through its own table', async () => {
      const room = fencedRoom('recon-canvas');
      room.recordType = 'canvasRoom';
      room.elements.set('mine', el('mine'));
      dbMock.canvasRoom.findUnique.mockResolvedValue({ content: JSON.stringify({ elements: [] }) });

      await runReconciliation();

      expect(dbMock.canvasRoom.findUnique).toHaveBeenCalled();
      expect(dbMock.file.findUnique).not.toHaveBeenCalled();
      expect(dbMock.canvasRoom.updateManyAndReturn).toHaveBeenCalled();
    });

    it('adopts a database element memory has never seen instead of deleting it', async () => {
      const room = fencedRoom('recon-only-db');
      room.elements.set('mine', el('mine'));
      dbMock.file.findUnique.mockResolvedValue({
        content: JSON.stringify({ elements: [el('mine'), el('theirs')] }),
        updatedAt: T1,
      });
      dbMock.file.updateManyAndReturn
        .mockResolvedValueOnce([])
        .mockResolvedValue([{ updatedAt: T2 }]);

      await runReconciliation();

      expect(dbMock.file.updateManyAndReturn).toHaveBeenCalledTimes(2);
      expect(room.elements.has('theirs')).toBe(true);
      expect(room.elements.has('mine')).toBe(true);
      expect(room.dirty).toBe(true);
    });

    it('repairs a memory-only divergence with one write and no read', async () => {
      const room = fencedRoom('recon-only-mem');
      room.elements.set('mine', el('mine'));
      dbMock.file.findUnique.mockResolvedValue({
        content: JSON.stringify({ elements: [] }),
      });

      await runReconciliation();

      expect(dbMock.file.findUnique).toHaveBeenCalledTimes(1);
      expect(dbMock.file.updateManyAndReturn).toHaveBeenCalledTimes(1);
      expect(room.dirty).toBe(false);
    });

    it('does nothing when the row no longer exists', async () => {
      const room = fencedRoom('recon-gone');
      room.elements.set('mine', el('mine'));
      dbMock.file.findUnique.mockResolvedValue(null);

      await runReconciliation();

      expect(dbMock.file.updateManyAndReturn).not.toHaveBeenCalled();
    });

    it('keeps the room when the verification query itself fails', async () => {
      dbMock.file.findUnique.mockRejectedValue(new Error('connection reset'));
      const room = fencedRoom('recon-throw');
      room.elements.set('mine', el('mine'));

      await expect(runReconciliation()).resolves.toBeUndefined();

      expect(rooms.has('recon-throw')).toBe(true);
      expect(room.dirty).toBe(true);
    });

    it('skips a room that is still being written', async () => {
      const room = fencedRoom('recon-writing');
      room.saving = true;
      await runReconciliation();
      expect(dbMock.file.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('releaseRoom', () => {
    it('is a no-op for a room this process never held', async () => {
      await expect(releaseRoom('never-owned')).resolves.toBeUndefined();
    });
  });
});
