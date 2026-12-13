import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { pickUserColor } from '@dripl/common';
import { logger } from './logger';
import { send, broadcast, roomUsersPayload, roomCursorsPayload } from './broadcast';
import {
  rooms,
  roomLastEmptyAt,
  userToRoomMap,
  wsToRoomMap,
  getOrCreateRoom,
  loadRoomElements,
  persistRoom,
} from './rooms';
import { subscribeToRoom, isRedisAvailable } from './redis';
import { acquireRoom } from './roomOwnership';
import { authorizeRoomAccess, authorizeShareRoomAccess, type RoomAccess } from './roomAccess';
import type { UserConnection, RoomState } from './types';
import { isUserSessionCurrent, type WsTicketPrincipal } from './auth';
import type { WsMessage } from './validation';
import type { HandlerCtx } from './handlers/types';

type JoinMessage = Extract<WsMessage, { type: 'join' | 'join_room' }>;

export const ACCESS_RECHECK_THROTTLE_MS = Number(process.env.ACCESS_RECHECK_THROTTLE_MS) || 30_000;

const DENIED: RoomAccess = { allowed: false, canEdit: false };

export interface ConnectionSession {
  readonly roomId: string | null;
  readonly userId: string | null;
  rejectReadOnlyMutation(): boolean;
  joined(): { room: RoomState; userId: string } | null;
  handlerCtx(room: RoomState, userId: string): HandlerCtx;
  revalidate(): Promise<boolean>;
  refresh(): Promise<boolean>;
  join(message: JoinMessage): Promise<void>;
  leave(): Promise<void>;
  dispose(): void;
}

export function createConnectionSession(opts: {
  ws: WebSocket;
  principal: WsTicketPrincipal;
  authUserId: string | null;
  onFanOut(roomId: string, payload: unknown): void;
}): ConnectionSession {
  const { ws, principal, authUserId, onFanOut } = opts;

  let roomId: string | null = null;
  let userId: string | null = null;
  let roomAccess: RoomAccess = DENIED;
  let lastAccessCheckAt = 0;

  const rejectReadOnlyMutation = (): boolean => {
    if (roomAccess.canEdit) return false;
    send(ws, { type: 'error', message: 'You have view-only access to this room' });
    return true;
  };

  const handlerCtx = (room: RoomState, id: string): HandlerCtx => ({
    ws,
    user: room.users.get(id) ?? {
      userId: id,
      displayName: 'Unknown',
      color: '#000000',
      ws,
      isAlive: true,
    },
    userId: id,
    roomId: room.roomId,
    room,
    logger,
    rejectReadOnlyMutation,
  });

  function closeRevokedSession(): false {
    roomAccess = DENIED;
    send(ws, { type: 'error', message: 'Room access has been revoked' });
    ws.close(4003, 'Room access revoked');
    return false;
  }

  async function resolveRoomAccess(target: string): Promise<RoomAccess> {
    if (principal.kind === 'share') {
      return authorizeShareRoomAccess(
        principal.fileId,
        target,
        principal.permission,
        principal.token
      );
    }
    if (!(await isUserSessionCurrent(principal))) return DENIED;
    const access = await authorizeRoomAccess(principal.userId, target);
    return principal.sessionExpiresAt > Date.now() ? access : DENIED;
  }

  const revalidate = async (): Promise<boolean> => {
    const target = roomId;
    if (!target) return true;
    const access = await resolveRoomAccess(target);
    if (roomId !== target) return true;
    if (!access.allowed) return closeRevokedSession();
    roomAccess = access;
    lastAccessCheckAt = Date.now();
    return true;
  };

  const refresh = async (): Promise<boolean> => {
    const now = Date.now();
    if (principal.kind === 'user' && principal.sessionExpiresAt <= now)
      return closeRevokedSession();
    if (now - lastAccessCheckAt >= ACCESS_RECHECK_THROTTLE_MS && !(await revalidate())) {
      return false;
    }
    if (!roomAccess.canEdit) {
      send(ws, { type: 'error', message: 'You have view-only access to this room' });
      return false;
    }
    return true;
  };

  const joined = (): { room: RoomState; userId: string } | null => {
    if (!roomId || !userId) return null;
    const room = rooms.get(roomId);
    if (!room) return null;
    return { room, userId };
  };

  async function join(message: JoinMessage): Promise<void> {
    const target = message.roomId;
    if (roomId && roomId !== target) {
      send(ws, {
        type: 'error',
        message: 'Leave the current room before joining another room',
      });
      return;
    }
    if (roomId === target) return;
    const access = await resolveRoomAccess(target);
    if (ws.readyState !== WebSocket.OPEN) return;
    if (!access.allowed) {
      send(ws, { type: 'error', message: 'You do not have access to this room' });
      ws.close(4003, 'Room access denied');
      return;
    }
    roomAccess = access;
    lastAccessCheckAt = Date.now();

    const ownership = await acquireRoom(target);
    if (ownership === 'foreign') {
      send(ws, {
        type: 'error',
        code: 'room_served_by_another_instance',
        message: 'This room is currently served by another server. Please reconnect.',
      });
      logger.warn({ event: 'ws_room_ownership_rejected', roomId: target });
      ws.close(4010, 'Room served by another instance');
      return;
    }

    const room = getOrCreateRoom(target);

    if (!room.loadedFromDb) {
      if (!room.loadingPromise) {
        room.loadingPromise = loadRoomElements(target);
      }
      try {
        room.elements = await room.loadingPromise;
        room.loadedFromDb = true;
      } finally {
        room.loadingPromise = undefined;
      }
    }
    const isExpired = principal.kind === 'user' && principal.sessionExpiresAt <= Date.now();
    if (ws.readyState !== WebSocket.OPEN || isExpired) {
      if (room.users.size === 0 && !roomLastEmptyAt.has(target)) {
        roomLastEmptyAt.set(target, Date.now());
      }
      if (ws.readyState === WebSocket.OPEN) closeRevokedSession();
      return;
    }

    const requestedName = message.type === 'join' ? message.displayName : message.userName;
    const requestedColor = message.type === 'join' ? message.color : undefined;

    const id = authUserId ?? `guest:${randomUUID()}`;
    const displayName = requestedName || `User-${id.slice(0, 4)}`;
    const color = requestedColor || pickUserColor();

    if (room.users.has(id)) {
      send(ws, {
        type: 'error',
        message: 'This account is already connected in another tab',
      });
      ws.close(4009, 'Duplicate connection');
      return;
    }

    roomId = target;
    userId = id;
    wsToRoomMap.set(ws, target);
    userToRoomMap.set(id, target);

    const connection: UserConnection = {
      userId: id,
      displayName,
      color,
      ws,
      isAlive: true,
      revalidate,
    };
    room.users.set(id, connection);
    (ws as WebSocket & { __user?: UserConnection }).__user = connection;

    send(ws, {
      type: 'sync_room_state',
      roomId: target,
      elements: Array.from(room.elements.values()),
      users: roomUsersPayload(room),
      cursors: roomCursorsPayload(room),
      yourUserId: id,
      readOnly: !roomAccess.canEdit,
      sceneAck: true,
      timestamp: Date.now(),
      sceneVersion: room.mutationVersion,
      protocolEpoch: 2,
    });

    broadcast(
      room,
      {
        type: 'user-join',
        roomId: target,
        userId: id,
        userName: displayName,
        displayName,
        color,
        timestamp: Date.now(),
      },
      id
    );

    if (isRedisAvailable()) {
      subscribeToRoom(target, payload => onFanOut(target, payload));
    }
  }

  async function leave(): Promise<void> {
    if (!roomId || !userId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    room.users.delete(userId);
    room.cursors.delete(userId);
    wsToRoomMap.delete(ws);
    if (userToRoomMap.get(userId) === roomId) {
      userToRoomMap.delete(userId);
    }

    broadcast(room, {
      type: 'user-leave',
      roomId,
      userId,
      timestamp: Date.now(),
    });

    if (room.users.size === 0) {
      void persistRoom(roomId).then(outcome => {
        if (outcome === 'failed') {
          logger.error({ event: 'leave_save_failure', roomId });
        }
      });
      roomLastEmptyAt.set(roomId, Date.now());
    }

    roomId = null;
    userId = null;
    roomAccess = DENIED;
  }

  function dispose(): void {
    if (!roomId || !userId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    const registeredConnection = room.users.get(userId);
    const ownsRegistration = registeredConnection?.ws === ws;
    if (ownsRegistration) {
      room.users.delete(userId);
      room.cursors.delete(userId);
      room.following.delete(userId);
      room.viewports.delete(userId);
      for (const [followerId, leaderId] of room.following) {
        if (leaderId === userId) {
          room.following.delete(followerId);
        }
      }
    }
    wsToRoomMap.delete(ws);
    if (ownsRegistration && userToRoomMap.get(userId) === room.roomId) {
      userToRoomMap.delete(userId);
    }

    if (ownsRegistration) {
      broadcast(room, {
        type: 'user-leave',
        roomId: room.roomId,
        userId,
        timestamp: Date.now(),
      });

      if (room.users.size === 0) {
        roomLastEmptyAt.set(room.roomId, Date.now());
      }
    }
  }

  return {
    get roomId() {
      return roomId;
    },
    get userId() {
      return userId;
    },
    rejectReadOnlyMutation,
    joined,
    handlerCtx,
    revalidate,
    refresh,
    join,
    leave,
    dispose,
  };
}
