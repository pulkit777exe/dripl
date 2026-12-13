import type { DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import type { RemoteUser } from '@/lib/store/helpers';
import { decideHealingAction } from './healing';
import type { ClientMessage } from './protocol';
import { computeReconnectDelay, shouldGiveUpReconnecting } from './reconnect';

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const ACCESS_DENIED_CLOSE_CODE = 4003;

interface Ref<T> {
  current: T;
}

export interface SocketLifecycleContext {
  roomId: string;
  wsRef: Ref<WebSocket | null>;
  reconnectAttemptRef: Ref<number>;
  reconnectTimerRef: Ref<number | null>;
  heartbeatTimerRef: Ref<number | null>;
  shouldReconnectRef: Ref<boolean>;
  isFirstSyncRef: Ref<boolean>;
  pendingElementsRef: Ref<DriplElement[] | null>;
  prevElementsRef: Ref<DriplElement[]>;
  activeUserIdRef: Ref<string>;
  displayNameRef: Ref<string>;
  colorRef: Ref<string>;
  setConnectionMessage: (message: string) => void;
  setIsStoreConnected: (connected: boolean) => void;
  setRemoteUsers: (users: Map<string, RemoteUser>) => void;
  clearRemoteCursors: () => void;
  clearElementLocks: () => void;
  send: (message: ClientMessage) => void;
  flushElementBroadcast: () => void;
  isCurrentSocket: (ws: WebSocket) => boolean;
  scheduleReconnect: (delayMs: number) => void;
}

function stopHeartbeat(ctx: SocketLifecycleContext): void {
  if (ctx.heartbeatTimerRef.current) {
    window.clearInterval(ctx.heartbeatTimerRef.current);
    ctx.heartbeatTimerRef.current = null;
  }
}

function startHeartbeat(ws: WebSocket, ctx: SocketLifecycleContext): void {
  stopHeartbeat(ctx);
  ctx.heartbeatTimerRef.current = window.setInterval(() => {
    ctx.send({ type: 'ping' });
    try {
      if (!ctx.isCurrentSocket(ws)) return;
      if (ws.readyState !== WebSocket.OPEN) return;
      const action = decideHealingAction(
        ctx.isFirstSyncRef.current,
        ctx.pendingElementsRef.current,
        ctx.prevElementsRef.current,
        useCanvasStore.getState().elements
      );
      if (action.kind === 'flush-pending') {
        ctx.flushElementBroadcast();
      } else if (action.kind === 'requeue') {
        ctx.pendingElementsRef.current = action.elements;
        ctx.flushElementBroadcast();
      }
    } catch {
      /* ignore bad frame */
    }
  }, HEARTBEAT_INTERVAL_MS);
}

export function handleSocketOpen(ws: WebSocket, ctx: SocketLifecycleContext): void {
  if (!ctx.isCurrentSocket(ws)) {
    ws.close();
    return;
  }
  ctx.setConnectionMessage('Connected');
  ctx.setIsStoreConnected(true);
  ctx.send({
    type: 'join',
    roomId: ctx.roomId,
    userId: ctx.activeUserIdRef.current,
    displayName: ctx.displayNameRef.current,
    color: ctx.colorRef.current,
  });

  startHeartbeat(ws, ctx);
}

export function handleSocketClose(ws: WebSocket, code: number, ctx: SocketLifecycleContext): void {
  if (ctx.wsRef.current !== ws) return;
  if (code === ACCESS_DENIED_CLOSE_CODE) {
    ctx.shouldReconnectRef.current = false;
    ctx.pendingElementsRef.current = null;
    ctx.setConnectionMessage('Access denied');
    ctx.setIsStoreConnected(false);
    stopHeartbeat(ctx);
    return;
  }
  ctx.setIsStoreConnected(false);
  ctx.setRemoteUsers(new Map());
  ctx.clearRemoteCursors();
  ctx.clearElementLocks();
  stopHeartbeat(ctx);

  if (!ctx.shouldReconnectRef.current) return;
  if (shouldGiveUpReconnecting(ctx.reconnectAttemptRef.current)) {
    ctx.setConnectionMessage('Connection lost — refresh to retry');
    return;
  }
  ctx.setConnectionMessage('Reconnecting...');
  const delay = computeReconnectDelay(ctx.reconnectAttemptRef.current);
  ctx.reconnectAttemptRef.current += 1;
  ctx.scheduleReconnect(delay);
}
