import type { DriplElement, MovedElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { reconcileScene } from '@/lib/scene';
import type { RemoteCursor, RemoteUser } from '@/lib/store/helpers';
import { rebasePendingScene } from './sceneDelta';
import type { SceneDeltaMessage, ServerMessage } from './protocol';

export interface RemoteElementsHandler {
  (added: DriplElement[], updated: DriplElement[], deleted: string[], moved?: MovedElement[]): void;
}

export interface FullSyncHandler {
  (elements: DriplElement[]): void;
}

interface Ref<T> {
  current: T;
}

export interface MessageRouterContext {
  activeUserIdRef: Ref<string>;
  prevElementsRef: Ref<DriplElement[]>;
  isFirstSyncRef: Ref<boolean>;
  pendingElementsRef: Ref<DriplElement[] | null>;
  followedUserIdRef: Ref<string | null>;
  onRemoteElementsRef: Ref<RemoteElementsHandler | undefined>;
  onFullSyncRef: Ref<FullSyncHandler | undefined>;
  setUserId: (userId: string) => void;
  setIsStoreConnected: (connected: boolean) => void;
  setRemoteUsers: (users: Map<string, RemoteUser>) => void;
  updateRemoteCursor: (userId: string, cursor: Omit<RemoteCursor, 'updatedAt'>) => void;
  addRemoteUser: (user: Omit<RemoteUser, 'lastSeenAt'>) => void;
  removeRemoteUser: (userId: string) => void;
  setElementLock: (elementId: string, userId: string) => void;
  releaseElementLock: (elementId: string) => void;
  flushElementBroadcast: () => void;
}

function guestName(userName?: string, displayName?: string): string {
  return displayName ?? userName ?? 'Guest';
}

function handleSyncRoomState(
  message: Extract<ServerMessage, { type: 'sync_room_state' | 'room-state' }>,
  ctx: MessageRouterContext
): void {
  const pending = ctx.pendingElementsRef.current;
  const rebased =
    pending && message.readOnly !== true
      ? rebasePendingScene(ctx.prevElementsRef.current, pending, message.elements)
      : null;
  ctx.pendingElementsRef.current = rebased;
  const synchronizedUserId =
    typeof message.yourUserId === 'string' && message.yourUserId.length > 0
      ? message.yourUserId
      : ctx.activeUserIdRef.current;
  ctx.activeUserIdRef.current = synchronizedUserId;
  ctx.setUserId(synchronizedUserId);
  ctx.onFullSyncRef.current?.(rebased ?? message.elements);
  ctx.prevElementsRef.current = message.elements;
  ctx.isFirstSyncRef.current = false;
  ctx.setIsStoreConnected(true);
  if (typeof message.readOnly === 'boolean') {
    useCanvasStore.getState().setReadOnly(message.readOnly);
  }

  const initialUsers = message.users.filter(user => user.userId !== synchronizedUserId);
  const now = Date.now();
  ctx.setRemoteUsers(
    new Map(
      initialUsers.map(user => [
        user.userId,
        {
          userId: user.userId,
          userName: guestName(user.userName, user.displayName),
          color: user.color,
          lastSeenAt: now,
        },
      ])
    )
  );
  for (const cursor of message.cursors ?? []) {
    if (cursor.userId === synchronizedUserId) continue;
    ctx.updateRemoteCursor(cursor.userId, {
      x: cursor.x,
      y: cursor.y,
      userName: guestName(cursor.userName, cursor.displayName),
      color: cursor.color,
    });
  }

  if (rebased) ctx.flushElementBroadcast();
}

export function applySceneDelta(
  baseline: DriplElement[],
  { added = [], updated = [], deleted = [], moved = [] }: SceneDeltaMessage
): DriplElement[] {
  const { changed, nextById } = reconcileScene({
    localById: new Map(baseline.map(element => [element.id, element])),
    added,
    updated,
    deleted,
    moved,
  });
  return changed ? Array.from(nextById.values()) : baseline;
}

function mergeSceneBatch(
  ctx: MessageRouterContext,
  added: DriplElement[],
  updated: DriplElement[],
  deleted: string[],
  moved: MovedElement[] = []
): void {
  if (!added.length && !updated.length && !deleted.length && !moved.length) return;

  const previous = ctx.prevElementsRef.current;
  const next = applySceneDelta(previous, { type: 'scene-delta', added, updated, deleted, moved });
  if (next !== previous) {
    const pending = ctx.pendingElementsRef.current;
    if (pending) ctx.pendingElementsRef.current = rebasePendingScene(previous, pending, next);
    ctx.prevElementsRef.current = next;
  }
  ctx.onRemoteElementsRef.current?.(added, updated, deleted, moved);
}

export function routeCollabMessage(message: ServerMessage, ctx: MessageRouterContext): boolean {
  if (message.type === 'sync_room_state' || message.type === 'room-state') {
    handleSyncRoomState(message, ctx);
    return true;
  }

  if (message.type === 'scene-update') {
    mergeSceneBatch(ctx, message.elements, [], []);
    return true;
  }

  if (message.type === 'scene-delta') {
    mergeSceneBatch(
      ctx,
      message.added || [],
      message.updated || [],
      message.deleted || [],
      message.moved || []
    );
    return true;
  }

  if (message.type === 'cursor_move' || message.type === 'cursor-move') {
    if (message.userId === ctx.activeUserIdRef.current) return true;
    ctx.updateRemoteCursor(message.userId, {
      x: message.x,
      y: message.y,
      userName: guestName(message.userName, message.displayName),
      color: message.color,
    });
    return true;
  }

  if (message.type === 'user_join' || message.type === 'user-join') {
    if (message.userId === ctx.activeUserIdRef.current) return true;
    ctx.addRemoteUser({
      userId: message.userId,
      userName: guestName(message.userName, message.displayName),
      color: message.color,
    });
    return true;
  }

  if (message.type === 'user_leave' || message.type === 'user-leave') {
    ctx.removeRemoteUser(message.userId);
    return true;
  }

  if (message.type === 'element-lock') {
    ctx.setElementLock(message.elementId, message.userId);
    return true;
  }

  if (message.type === 'element-unlock') {
    ctx.releaseElementLock(message.elementId);
    return true;
  }

  if (message.type === 'viewport-update') {
    if (ctx.followedUserIdRef.current === message.userId) {
      const store = useCanvasStore.getState();
      store.setPan(message.panX, message.panY);
      store.setZoom(message.zoom);
    }
    return true;
  }

  return false;
}
