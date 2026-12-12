'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import {
  computeSceneDelta,
  rebasePendingScene,
  takeSceneDeltaBatch,
} from '@/lib/collab/sceneDelta';
import { applySceneDelta, routeCollabMessage } from '@/lib/collab/messageRouter';
import {
  handleSocketClose,
  handleSocketOpen,
  type SocketLifecycleContext,
} from '@/lib/collab/socket-lifecycle';
import type {
  ClientMessage,
  CollabUser,
  ServerMessage,
  UseCollaborationOptions,
  UseCollaborationReturn,
} from '@/lib/collab/protocol';
import { getWsTicket, safeColor } from '@/lib/collab/connection';
import {
  getRoomDraftGeneration,
  recoverRoomDraft,
  saveRoomDraft,
  type RoomDraftScope,
} from '@/lib/collab/roomDraft';
import { computeReconnectDelay, shouldGiveUpReconnecting } from '@/lib/collab/reconnect';

// JSON scene deltas are the wire protocol. A previous revision kept a dormant
// Yjs adapter behind YJS_WIRE_ENABLED=false; it gated only reads while write
// paths duplicated state into a Y.Doc, so it was removed outright (2026-09-27)
// rather than left to rot. Reintroducing Yjs is a protocol project, not a
// flag flip — see docs/collaboration-crdt-e2ee-decision.md.

// Wire-protocol types live in lib/collab/protocol.ts. `CollabUser` and the
// option/return interfaces are re-exported here so existing import sites
// (`@/hooks/useCollaboration`) keep working.
export type {
  CollabUser,
  UseCollaborationOptions,
  UseCollaborationReturn,
} from '@/lib/collab/protocol';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:3001';
const SCENE_ACK_TIMEOUT_MS = 10000;

interface InFlightScene {
  clientMsgId: string;
  elements: DriplElement[];
  timer: number;
}

export function useCollaboration(
  roomId: string | null,
  options: UseCollaborationOptions = {}
): UseCollaborationReturn {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const pendingElementsRef = useRef<DriplElement[] | null>(null);
  const elementBroadcastTimerRef = useRef<number | null>(null);
  const prevElementsRef = useRef<DriplElement[]>([]);
  const isFirstSyncRef = useRef(true);
  const hasRoomSnapshotRef = useRef(false);
  const sceneAckEnabledRef = useRef(false);
  const oversizedChangeRef = useRef(false);
  const inFlightSceneRef = useRef<InFlightScene | null>(null);
  const unreceivedSceneRef = useRef<DriplElement[] | null>(null);
  const verifiedRoomUserRef = useRef<string | null>(null);
  const draftScopeRef = useRef<RoomDraftScope | null>(null);
  const draftGenerationRef = useRef(getRoomDraftGeneration());
  const shouldReconnectRef = useRef(true);
  const reconnectAttemptRef = useRef(0);
  const lastCursorSentAtRef = useRef(0);

  // Follow mode
  const followedUserIdRef = useRef<string | null>(null);
  const viewportBroadcastThrottleRef = useRef(0);

  const [connectionMessage, setConnectionMessage] = useState('Reconnecting...');

  // Single source of truth: connection and presence live in the Zustand store
  // (collabSlice). A previous revision mirrored them in local useState
  // (isConnected, collaboratorsMap), which meant two sources for the same UI
  // and double renders on every cursor move. Derive read-only views here.
  const isConnected = useCanvasStore(state => state.isConnected);
  const remoteUsers = useCanvasStore(state => state.remoteUsers);
  const remoteCursors = useCanvasStore(state => state.remoteCursors);

  const fallbackUserIdRef = useRef(crypto.randomUUID());
  const userId = useCanvasStore(state => state.userId) ?? fallbackUserIdRef.current;
  const activeUserIdRef = useRef(userId);
  // Publish the pre-sync self into the store: every self-check (cursor
  // filtering, lock guards, eraser ownership) reads `store.userId`, so the
  // fallback must live there too rather than only in this hook's ref. The
  // server's `yourUserId` overwrites it on sync, and the route writers
  // (auth id, anonymous share id) overwrite it on mount — whichever lands
  // last wins, and all readers agree in every order.
  useEffect(() => {
    if (useCanvasStore.getState().userId == null) {
      useCanvasStore.getState().setUserId(fallbackUserIdRef.current);
    }
  }, []);
  const setUserId = useCanvasStore(state => state.setUserId);
  const setIsStoreConnected = useCanvasStore(state => state.setIsConnected);
  const setRemoteUsers = useCanvasStore(state => state.setRemoteUsers);
  const addRemoteUser = useCanvasStore(state => state.addRemoteUser);
  const removeRemoteUser = useCanvasStore(state => state.removeRemoteUser);
  const updateRemoteCursor = useCanvasStore(state => state.updateRemoteCursor);
  const clearRemoteCursors = useCanvasStore(state => state.clearRemoteCursors);
  const clearElementLocks = useCanvasStore(state => state.clearElementLocks);
  const setElementLock = useCanvasStore(state => state.setElementLock);
  const releaseElementLock = useCanvasStore(state => state.releaseElementLock);

  const displayNameRef = useRef((options.displayName?.trim() || 'Guest').slice(0, 50));
  const shareToken = options.shareToken ?? null;
  const colorRef = useRef('#6965db');
  const onRemoteElementsRef = useRef(options.onRemoteElements);
  const onFullSyncRef = useRef(options.onFullSync);

  useEffect(() => {
    onRemoteElementsRef.current = options.onRemoteElements;
    onFullSyncRef.current = options.onFullSync;
  }, [options.onFullSync, options.onRemoteElements]);

  useEffect(() => {
    if (options.displayName?.trim()) {
      displayNameRef.current = options.displayName.trim().slice(0, 50);
    }
  }, [options.displayName]);

  const send = useCallback((message: ClientMessage) => {
    // A closed socket means the message is dropped, not buffered. There used to be an
    // offline queue here, but it was unreachable: the only two callers that send a
    // scene-typed message live inside `flushElementBroadcast`, which returns at its own
    // readyState guard *before* reaching `send`. So nothing was ever enqueued, and the
    // replay loop that drained it always iterated an empty array.
    //
    // Scene work made while disconnected is recovered by `pendingElementsRef` and the
    // post-sync flush in `messageRouter` -- one path, and it works. Other message types
    // (cursor moves, locks, viewport) are deliberately not replayed: a stale cursor or a
    // stale lock is worse than no cursor and no lock.
    if (wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify(message));
  }, []);

  const clearInFlightScene = useCallback((): InFlightScene | null => {
    const inFlight = inFlightSceneRef.current;
    if (inFlight) window.clearTimeout(inFlight.timer);
    inFlightSceneRef.current = null;
    return inFlight;
  }, []);

  const persistRoomDraft = useCallback(() => {
    const scope = draftScopeRef.current;
    if (!scope || draftGenerationRef.current !== getRoomDraftGeneration()) return;
    const submitted = inFlightSceneRef.current?.elements ?? unreceivedSceneRef.current;
    saveRoomDraft(
      scope,
      prevElementsRef.current,
      pendingElementsRef.current ?? submitted,
      submitted ?? undefined
    );
  }, []);

  const flushElementBroadcast = useCallback(
    function flush() {
      if (elementBroadcastTimerRef.current !== null) {
        window.clearTimeout(elementBroadcastTimerRef.current);
        elementBroadcastTimerRef.current = null;
      }
      const pending = pendingElementsRef.current;
      const socket = wsRef.current;
      if (!pending || !roomId) return;
      if (
        !hasRoomSnapshotRef.current ||
        inFlightSceneRef.current ||
        socket?.readyState !== WebSocket.OPEN
      ) {
        persistRoomDraft();
        return;
      }

      const baseline = prevElementsRef.current;
      const delta = computeSceneDelta(baseline, pending);
      if (
        !delta.added.length &&
        !delta.updated.length &&
        !delta.deleted.length &&
        !delta.moved.length
      ) {
        pendingElementsRef.current = null;
        persistRoomDraft();
        if (oversizedChangeRef.current) setConnectionMessage('Connected');
        oversizedChangeRef.current = false;
        return;
      }

      const clientMsgId = crypto.randomUUID();
      const batch = takeSceneDeltaBatch(delta, clientMsgId);
      if (!batch) {
        if (!oversizedChangeRef.current) {
          setConnectionMessage('An edit is too large to sync. Reduce it or export a copy.');
        }
        oversizedChangeRef.current = true;
        persistRoomDraft();
        return;
      }
      if (oversizedChangeRef.current) setConnectionMessage('Connected');
      oversizedChangeRef.current = false;

      // A compact move changes only its transmitted fields. Use the
      // submitted wire state as a recovery predecessor while the ACK is pending.
      const sent =
        batch.hasMore || sceneAckEnabledRef.current
          ? applySceneDelta(baseline, batch.message)
          : pending;
      if (sceneAckEnabledRef.current) {
        const timer = window.setTimeout(() => {
          if (wsRef.current === socket && inFlightSceneRef.current?.clientMsgId === clientMsgId) {
            socket.close();
          }
        }, SCENE_ACK_TIMEOUT_MS);
        inFlightSceneRef.current = { clientMsgId, elements: sent, timer };
      } else {
        // Compatibility with servers that do not advertise acknowledgements.
        prevElementsRef.current = sent;
        if (batch.hasMore) elementBroadcastTimerRef.current = window.setTimeout(flush, 50);
      }
      pendingElementsRef.current = batch.hasMore ? pending : null;
      persistRoomDraft();
      send(batch.message);
    },
    [persistRoomDraft, roomId, send]
  );

  const broadcastElements = useCallback(
    (nextElements: DriplElement[]) => {
      // A room page mounts with whatever scene is already in the global store.
      // Never turn that pre-join snapshot into a delete/update message: the
      // server's initial sync is authoritative, and the local scene may belong
      // to a previously opened canvas.
      if (isFirstSyncRef.current) return;
      pendingElementsRef.current = nextElements;
      // Coalesce pointer-move updates into a bounded stream. JSON remains the
      // authoritative protocol; the old immediate path could send two large
      // messages per frame and exceed the 30-message/s server budget.
      if (elementBroadcastTimerRef.current === null) {
        elementBroadcastTimerRef.current = window.setTimeout(() => {
          elementBroadcastTimerRef.current = null;
          flushElementBroadcast();
        }, 50);
      }
    },
    [flushElementBroadcast]
  );

  const broadcastCursor = useCallback(
    (x: number, y: number) => {
      const now = Date.now();
      if (now - lastCursorSentAtRef.current < 50) return;
      lastCursorSentAtRef.current = now;
      send({
        type: 'cursor-move',
        x,
        y,
        userName: displayNameRef.current,
        displayName: displayNameRef.current,
        color: colorRef.current,
      });
    },
    [send]
  );

  const lockElement = useCallback(
    (elementId: string) => {
      send({ type: 'element-lock', elementId });
    },
    [send]
  );

  const unlockElement = useCallback(
    (elementId: string) => {
      send({ type: 'element-unlock', elementId });
    },
    [send]
  );

  const heartbeatLockElement = useCallback(
    (elementId: string) => {
      send({ type: 'element-lock-heartbeat', elementId });
    },
    [send]
  );

  const followUser = useCallback(
    (targetUserId: string) => {
      followedUserIdRef.current = targetUserId;
      send({ type: 'follow-user', targetUserId });
    },
    [send]
  );

  const unfollowUser = useCallback(() => {
    followedUserIdRef.current = null;
    send({ type: 'unfollow-user' });
  }, [send]);

  const broadcastViewport = useCallback(
    (panX: number, panY: number, zoom: number) => {
      const now = Date.now();
      if (now - viewportBroadcastThrottleRef.current < 100) return;
      viewportBroadcastThrottleRef.current = now;
      send({ type: 'viewport-update', panX, panY, zoom });
    },
    [send]
  );

  useEffect(() => {
    // Refs survive a route change because the hook component may be reused.
    // Reset all room-scoped outbound state before the new socket can join;
    // otherwise a previous room's pending snapshot can delete the new room's
    // elements when its first sync arrives.
    isFirstSyncRef.current = true;
    hasRoomSnapshotRef.current = false;
    sceneAckEnabledRef.current = false;
    oversizedChangeRef.current = false;
    pendingElementsRef.current = null;
    prevElementsRef.current = [];
    unreceivedSceneRef.current = null;
    verifiedRoomUserRef.current = null;
    draftScopeRef.current = null;
  }, [roomId, shareToken]);

  useEffect(() => {
    if (!roomId) {
      shouldReconnectRef.current = false;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (elementBroadcastTimerRef.current !== null) {
        window.clearTimeout(elementBroadcastTimerRef.current);
        elementBroadcastTimerRef.current = null;
      }
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      setIsStoreConnected(false);
      setConnectionMessage('Disconnected');
      useCanvasStore.getState().setReadOnly(false);
      setRemoteUsers(new Map());
      clearRemoteCursors();
      clearElementLocks();
      return;
    }

    shouldReconnectRef.current = true;
    // A room is read-only until the authoritative sync has arrived. This keeps
    // pre-sync local mutations (including AI output) from being silently
    // replaced by the server snapshot.
    useCanvasStore.getState().setReadOnly(true);
    let disposed = false;
    let ticketAbortController: AbortController | null = null;

    const savedColor = localStorage.getItem('dripl_cursor_color');
    if (savedColor) colorRef.current = safeColor(savedColor, colorRef.current);

    const scheduleReconnect = (delay: number) => {
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed || !shouldReconnectRef.current) return;
      ticketAbortController?.abort();
      const controller = new AbortController();
      ticketAbortController = controller;
      let ws: WebSocket;
      try {
        const ticket = await getWsTicket(shareToken, controller.signal);
        if (disposed || controller.signal.aborted || !shouldReconnectRef.current) return;
        ws = new WebSocket(`${WS_URL}?ticket=${encodeURIComponent(ticket)}`);
      } catch (error) {
        if (disposed || controller.signal.aborted || !shouldReconnectRef.current) return;
        const status = (error as { status?: number } | null)?.status;
        if (status === 401 || status === 403 || status === 404 || status === 410) {
          shouldReconnectRef.current = false;
          setConnectionMessage(
            status === 401 && !shareToken ? 'Sign in to join this room' : 'Access denied'
          );
        } else if (shouldGiveUpReconnecting(reconnectAttemptRef.current)) {
          setConnectionMessage('Could not connect. Refresh to retry.');
        } else {
          setConnectionMessage('Reconnecting...');
          scheduleReconnect(computeReconnectDelay(reconnectAttemptRef.current++));
        }
        return;
      } finally {
        if (ticketAbortController === controller) ticketAbortController = null;
      }
      if (disposed || !shouldReconnectRef.current) {
        ws.close();
        return;
      }
      wsRef.current = ws;

      const socketCtx = (): SocketLifecycleContext => ({
        roomId,
        wsRef,
        reconnectAttemptRef,
        reconnectTimerRef,
        heartbeatTimerRef,
        shouldReconnectRef,
        isFirstSyncRef,
        pendingElementsRef,
        prevElementsRef,
        activeUserIdRef,
        displayNameRef,
        colorRef,
        setConnectionMessage,
        setIsStoreConnected,
        setRemoteUsers,
        clearRemoteCursors,
        clearElementLocks,
        send,
        flushElementBroadcast,
        isCurrentSocket: candidate => !disposed && wsRef.current === candidate,
        scheduleReconnect,
      });

      ws.onopen = () => {
        handleSocketOpen(ws, socketCtx());
      };

      ws.onmessage = (event: MessageEvent) => {
        if (wsRef.current !== ws) return;
        // The server speaks JSON only. Binary frames have no protocol left
        // (the Yjs wire format was removed), so ignore them outright.
        if (event.data instanceof ArrayBuffer || event.data instanceof Blob) {
          return;
        }

        // Handle JSON messages
        let parsed: ServerMessage | null;
        try {
          parsed = JSON.parse(event.data) as ServerMessage | null;
        } catch {
          return;
        }
        const message = parsed;
        if (!message) return;
        if (message.type === 'scene-ack') {
          const inFlight = inFlightSceneRef.current;
          if (inFlight?.clientMsgId !== message.clientMsgId) return;
          clearInFlightScene();
          if (message.delta) {
            prevElementsRef.current = applySceneDelta(prevElementsRef.current, message.delta);
          }
          if (!message.complete) {
            // The next authoritative snapshot resolves rejected records. Keep
            // edits made after the rejected batch instead of replaying it.
            const pending = pendingElementsRef.current;
            if (pending) {
              pendingElementsRef.current = rebasePendingScene(
                inFlight.elements,
                pending,
                prevElementsRef.current
              );
            }
            hasRoomSnapshotRef.current = false;
            persistRoomDraft();
            ws.close();
          } else {
            persistRoomDraft();
            flushElementBroadcast();
          }
          return;
        }

        const isSnapshot = message.type === 'sync_room_state' || message.type === 'room-state';
        if (isSnapshot) {
          if (
            !Array.isArray(message.elements) ||
            !Array.isArray(message.users) ||
            ('roomId' in message && message.roomId !== roomId)
          )
            return;
          const verifiedUser =
            typeof message.yourUserId === 'string' && message.yourUserId
              ? message.yourUserId
              : null;
          if (verifiedRoomUserRef.current && verifiedRoomUserRef.current !== verifiedUser) {
            pendingElementsRef.current = null;
            unreceivedSceneRef.current = null;
          }
          verifiedRoomUserRef.current = verifiedUser;

          // A capability/guest identity is transient. Only freshly authorized,
          // writable rooms with a stable server-confirmed account may restore.
          const scope =
            draftGenerationRef.current === getRoomDraftGeneration() &&
            !shareToken &&
            verifiedUser &&
            !verifiedUser.startsWith('guest:') &&
            message.readOnly === false &&
            message.sceneAck === true
              ? { roomId, userId: verifiedUser }
              : null;
          draftScopeRef.current = scope;
          if (scope && !hasRoomSnapshotRef.current) {
            const recovered = recoverRoomDraft(scope, message.elements);
            if (recovered !== undefined) {
              prevElementsRef.current = message.elements;
              pendingElementsRef.current = recovered;
            }
          }
          unreceivedSceneRef.current = null;
          reconnectAttemptRef.current = 0;
          sceneAckEnabledRef.current = message.sceneAck === true;
          oversizedChangeRef.current = false;
          hasRoomSnapshotRef.current = true;
        }

        const previous = prevElementsRef.current;
        const hadPending = pendingElementsRef.current !== null;
        // Scene/presence dispatch lives in lib/collab/messageRouter so the
        // hook stays a transport lifecycle owner.
        routeCollabMessage(message, {
          activeUserIdRef,
          prevElementsRef,
          isFirstSyncRef,
          pendingElementsRef,
          followedUserIdRef,
          onRemoteElementsRef,
          onFullSyncRef,
          setUserId,
          setIsStoreConnected,
          setRemoteUsers,
          updateRemoteCursor,
          addRemoteUser,
          removeRemoteUser,
          setElementLock,
          releaseElementLock,
          flushElementBroadcast,
        });
        const inFlight = inFlightSceneRef.current;
        const next = prevElementsRef.current;
        if (
          inFlight &&
          next !== previous &&
          (message.type === 'scene-delta' || message.type === 'scene-update')
        ) {
          inFlight.elements = rebasePendingScene(previous, inFlight.elements, next) ?? next;
        }
        if (isSnapshot || (next !== previous && (hadPending || inFlight))) persistRoomDraft();
      };

      ws.onclose = event => {
        if (disposed || wsRef.current !== ws) return;
        hasRoomSnapshotRef.current = false;
        const inFlight = clearInFlightScene();
        if (inFlight && shouldReconnectRef.current) {
          unreceivedSceneRef.current = inFlight.elements;
          pendingElementsRef.current ??= inFlight.elements;
        }
        persistRoomDraft();
        handleSocketClose(ws, event.code, socketCtx());
      };
    };

    const cursorCleanupTimer = window.setInterval(() => {
      const state = useCanvasStore.getState();
      const now = Date.now();
      state.remoteCursors.forEach((cursor, uid) => {
        if (now - cursor.updatedAt > 5000) {
          state.removeRemoteCursor(uid);
        }
      });
      // Presence has a longer fuse than cursors: an idle-but-connected
      // reader keeps their avatar, while a user whose leave was missed
      // (no join/cursor proof for 30s) is evicted from both maps instead of
      // lingering in the avatar list and rendering at 0,0.
      state.remoteUsers.forEach((user, uid) => {
        if (now - user.lastSeenAt > 30000) {
          state.removeRemoteUser(uid);
        }
      });
    }, 5000);

    void connect();

    // Reconnect immediately when browser comes back online
    const handleOnline = () => {
      if (!shouldReconnectRef.current) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) return;
      // Reset attempts and reconnect immediately
      reconnectAttemptRef.current = 0;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      // Same fire-and-forget contract as the initial connect above.
      void connect();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('pagehide', persistRoomDraft);

    return () => {
      persistRoomDraft();
      disposed = true;
      shouldReconnectRef.current = false;
      hasRoomSnapshotRef.current = false;
      clearInFlightScene();
      ticketAbortController?.abort();
      ticketAbortController = null;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pagehide', persistRoomDraft);
      window.clearInterval(cursorCleanupTimer);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (elementBroadcastTimerRef.current !== null) {
        window.clearTimeout(elementBroadcastTimerRef.current);
        elementBroadcastTimerRef.current = null;
      }
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
      }
      send({ type: 'leave' });
      wsRef.current?.close();
      setIsStoreConnected(false);
      setConnectionMessage('Disconnected');
      setRemoteUsers(new Map());
      clearRemoteCursors();
    };
  }, [
    WS_URL,
    addRemoteUser,
    clearElementLocks,
    clearInFlightScene,
    clearRemoteCursors,
    flushElementBroadcast,
    persistRoomDraft,
    removeRemoteUser,
    roomId,
    shareToken,
    send,
    setIsStoreConnected,
    setRemoteUsers,
    setUserId,
    updateRemoteCursor,
  ]);

  // Derived read-only view over the store's remoteUsers + remoteCursors.
  // Users without a cursor yet (just joined) render at 0,0.
  const collaborators: CollabUser[] = useMemo(
    () =>
      Array.from(remoteUsers.values()).map(user => {
        const cursor = remoteCursors.get(user.userId);
        return {
          userId: user.userId,
          displayName: user.userName,
          color: user.color,
          x: cursor?.x ?? 0,
          y: cursor?.y ?? 0,
          updatedAt: cursor?.updatedAt ?? 0,
        };
      }),
    [remoteUsers, remoteCursors]
  );

  const disconnect = useCallback(() => {
    persistRoomDraft();
    draftScopeRef.current = null;
    shouldReconnectRef.current = false;
    hasRoomSnapshotRef.current = false;
    clearInFlightScene();
    if (reconnectTimerRef.current) {
      window.clearTimeout(reconnectTimerRef.current);
    }
    if (heartbeatTimerRef.current) {
      window.clearInterval(heartbeatTimerRef.current);
    }
    if (wsRef.current) {
      send({ type: 'leave' });
      wsRef.current.close();
    }
    setIsStoreConnected(false);
    setConnectionMessage('Disconnected');
    setRemoteUsers(new Map());
    clearRemoteCursors();
  }, [
    clearInFlightScene,
    clearRemoteCursors,
    persistRoomDraft,
    send,
    setIsStoreConnected,
    setRemoteUsers,
  ]);

  return {
    isConnected,
    connectionMessage,
    collaborators,
    broadcastElements,
    broadcastCursor,
    lockElement,
    unlockElement,
    heartbeatLockElement,
    followUser,
    unfollowUser,
    broadcastViewport,
    disconnect,
  };
}
