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

/**
 * Context for the collaboration message router.
 *
 * All hook-owned mutable state arrives as refs (stable identity, read at
 * dispatch time), all store writes as the stable Zustand actions. This keeps
 * the router a pure dispatch function over its inputs — no hook calls, no
 * JSX — so it can live outside the 800-line `useCollaboration` orchestrator
 * without changing a single merge semantic.
 */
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
  /** Re-run the coalesced outbound broadcast (healing / post-sync replay). */
  flushElementBroadcast: () => void;
  /** Send raw text on the current socket (offline-queue replay path). */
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
  // Cursor positions arrive via updateRemoteCursor below and live
  // cursor-move messages; the collaborators view derives from the
  // store, so no second map is kept here.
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

/**
 * Merge a server scene batch into the local scene and refresh the outbound
 * delta baseline. Empty batches are no-ops so baseline identity is stable
 * when nothing changed.
 */
function mergeSceneBatch(
  ctx: MessageRouterContext,
  added: DriplElement[],
  updated: DriplElement[],
  deleted: string[],
  moved: MovedElement[] = []
): void {
  if (!added.length && !updated.length && !deleted.length && !moved.length) return;

  // Apply the incoming packet to the wire baseline first. The displayed scene
  // can contain local work that the coalescing timer has yet to send.
  const previous = ctx.prevElementsRef.current;
  const next = applySceneDelta(previous, { type: 'scene-delta', added, updated, deleted, moved });
  if (next !== previous) {
    const pending = ctx.pendingElementsRef.current;
    if (pending) ctx.pendingElementsRef.current = rebasePendingScene(previous, pending, next);
    ctx.prevElementsRef.current = next;
  }
  ctx.onRemoteElementsRef.current?.(added, updated, deleted, moved);
}

/**
 * Route one parsed server message. Returns `true` when the message was
 * handled (including intentional no-ops); unknown shapes return `false`.
 */
export function routeCollabMessage(message: ServerMessage, ctx: MessageRouterContext): boolean {
  if (message.type === 'sync_room_state' || message.type === 'room-state') {
    handleSyncRoomState(message, ctx);
    return true;
  }

  if (message.type === 'scene-update') {
    // Legacy packets contain only a subset of the live scene.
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

  // NOTE: the server fans every scene mutation out as `scene-delta`
  // (uniform relay — see apps/ws-server/src/handlers/scene.ts), so there
  // are intentionally no `add_element` / `update_element` / `delete_element`
  // / `element-update` receiver branches here. Those shapes only ever
  // travel client→server from legacy senders.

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
    // removeRemoteUser also drops that user's cursor from the store.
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
    // Apply viewport from followed user
    if (ctx.followedUserIdRef.current === message.userId) {
      const store = useCanvasStore.getState();
      store.setPan(message.panX, message.panY);
      store.setZoom(message.zoom);
    }
    return true;
  }

  // `pong` (heartbeat acks, incl. clientMsgId dedup acks) and `error`
  // carry no scene state; the socket lifecycle owns them.
  return false;
}
