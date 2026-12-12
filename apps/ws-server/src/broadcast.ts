import { WebSocket } from 'ws';
import type { RoomState } from './types';

const PRESENCE_BACKLOG_BYTES = 256_000;
const RELIABLE_BACKLOG_BYTES = 4_000_000;

function isTransientPresence(payload: unknown): boolean {
  return (
    payload !== null &&
    typeof payload === 'object' &&
    'type' in payload &&
    (payload.type === 'cursor_move' || payload.type === 'viewport-update')
  );
}

function canSend(ws: WebSocket, transient: boolean): boolean {
  if (ws.readyState !== WebSocket.OPEN) return false;
  const backlog = ws.bufferedAmount;
  if (transient && backlog >= PRESENCE_BACKLOG_BYTES) return false;
  if (backlog >= RELIABLE_BACKLOG_BYTES) {
    // Do not silently drop a scene update or wait for a close frame behind the
    // same backlog. Rejoining the room gives the peer a fresh snapshot.
    ws.terminate();
    return false;
  }
  return true;
}

export function send(ws: WebSocket, payload: unknown): void {
  if (!canSend(ws, isTransientPresence(payload))) return;
  ws.send(JSON.stringify(payload));
}

export function broadcast(room: RoomState, payload: unknown, exceptUserId?: string): void {
  const transient = isTransientPresence(payload);
  let data: string | undefined;
  for (const user of room.users.values()) {
    if (user.userId === exceptUserId || !canSend(user.ws, transient)) continue;
    data ??= JSON.stringify(payload);
    user.ws.send(data);
  }
}

export function roomUsersPayload(room: RoomState) {
  return Array.from(room.users.values()).map(user => ({
    userId: user.userId,
    userName: user.displayName,
    displayName: user.displayName,
    color: user.color,
  }));
}

export function roomCursorsPayload(room: RoomState) {
  return Array.from(room.cursors.entries()).map(([userId, cursor]) => {
    const user = room.users.get(userId);
    return {
      userId,
      x: cursor.x,
      y: cursor.y,
      userName: user?.displayName ?? 'Unknown',
      displayName: user?.displayName ?? 'Unknown',
      color: user?.color ?? '#000000',
    };
  });
}
