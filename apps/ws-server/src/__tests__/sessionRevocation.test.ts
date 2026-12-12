import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { db, loadStoredTokenVersion } from '@dripl/db';
import { getOrCreateRoom, rooms, roomLastEmptyAt, userToRoomMap, wsToRoomMap } from '../rooms';
import { createConnectionSession } from '../session';
import { fixtureUserTicket } from './fixtureUserTicket';

vi.mock('@dripl/db', () => ({
  loadStoredTokenVersion: vi.fn(),
  db: { file: { findFirst: vi.fn() } },
}));

vi.mock('../roomOwnership', () => ({ acquireRoom: async () => 'unavailable' }));
vi.mock('../redis', () => ({ isRedisAvailable: () => false, publishToRoom: () => undefined }));

const userId = 'owner';
const roomId = 'file';
const readVersion = vi.mocked(loadStoredTokenVersion);
const readAccess = vi.mocked(db.file.findFirst);

function openSession() {
  const socket = { readyState: WebSocket.OPEN, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
  const principal = fixtureUserTicket(userId);
  const session = createConnectionSession({
    ws: socket as unknown as WebSocket,
    principal,
    authUserId: userId,
    onFanOut: vi.fn(),
  });
  return { socket, principal, session };
}

const joinMessage = { type: 'join' as const, roomId, displayName: 'Owner' };

beforeEach(() => {
  vi.useFakeTimers();
  readVersion.mockReset().mockResolvedValue(0);
  readAccess.mockReset().mockResolvedValue({ userId, sharedWith: [], team: null } as never);
  getOrCreateRoom(roomId).loadedFromDb = true;
});

afterEach(() => {
  rooms.clear();
  roomLastEmptyAt.clear();
  userToRoomMap.clear();
  wsToRoomMap.clear();
  vi.useRealTimers();
});

describe('room session revocation', () => {
  it('refuses a room snapshot if the session was revoked after ticket redemption', async () => {
    const { socket, session } = openSession();
    readVersion.mockResolvedValue(1);

    await session.join(joinMessage);

    expect(session.joined()).toBeNull();
    expect(readAccess).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledWith(4003, 'Room access denied');
  });

  it('disconnects a live room during revalidation even while membership remains valid', async () => {
    const { socket, session } = openSession();
    await session.join(joinMessage);
    expect(session.joined()?.userId).toBe(userId);
    readVersion.mockResolvedValue(1);

    await expect(session.revalidate()).resolves.toBe(false);

    expect(socket.close).toHaveBeenCalledWith(4003, 'Room access revoked');
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: 'error', message: 'Room access has been revoked' })
    );
  });

  it('blocks edits at the session deadline before the next scheduled sweep', async () => {
    const { socket, principal, session } = openSession();
    await session.join(joinMessage);
    vi.setSystemTime(principal.sessionExpiresAt);

    await expect(session.refresh()).resolves.toBe(false);

    expect(socket.close).toHaveBeenCalledWith(4003, 'Room access revoked');
    expect(readVersion).toHaveBeenCalledOnce();
  });
});
