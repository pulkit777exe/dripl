import { env } from './env';

import * as Sentry from '@sentry/node';
import { logger } from './logger';
export { logger };

if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
  });
}

import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { DriplElement } from '@dripl/common';
import { MAX_MESSAGE_BYTES } from '@dripl/common';
import { parseAllowedOrigins } from '@dripl/utils/origin';
import { initializeDb, db } from '@dripl/db';
import { createMessageHandler } from './dispatch';
import type { UserConnection } from './types';
import { resolveTicketFromUrl, validateTicket } from './auth';
import { createConnectionSession, ACCESS_RECHECK_THROTTLE_MS } from './session';
export { ACCESS_RECHECK_THROTTLE_MS };
import { send, broadcast } from './broadcast';
import {
  runHeartbeatTick,
  runAuthorizationSweep,
  runPeriodicSave,
  runLockSweep,
  runReconciliation,
} from './lifecycle';
import {
  rooms,
  saveTimeouts,
  roomLastEmptyAt,
  userToRoomMap,
  wsToRoomMap,
  awaitSettledPersist,
  type PersistOutcome,
} from './rooms';
import { setRateLimitIdentity, removeRateLimitIdentity } from './rateLimiter';
import { isRedisAvailable, unsubscribeFromRoom } from './redis';
import { onRoomOwnershipLost, releaseAllRooms } from './roomOwnership';
import { applyRemoteSceneMessage } from './sceneCommit';

const MAX_EARLY_BUFFER_BYTES = 1_000_000;
const MAX_SERIALIZED_QUEUE_BYTES = 2_000_000;
const MAX_CONNECTIONS = Number(process.env.WS_MAX_CONNECTIONS) || 500;

export async function start() {
  try {
    await initializeDb();
    logger.info({ event: 'db_connected' });
  } catch (err) {
    logger.error({ event: 'db_connection_failed', err });
    process.exit(1);
  }
}

function handleRedisMessage(roomId: string, payload: unknown): void {
  const room = rooms.get(roomId);
  if (!room) return;

  const msg = payload as {
    type: string;
    elements?: DriplElement[];
    added?: DriplElement[];
    updated?: DriplElement[];
    deleted?: string[];
    elementId?: string;
    element?: DriplElement;
    x?: number;
    y?: number;
    userId?: string;
    userName?: string;
    displayName?: string;
    color?: string;
  };

  switch (msg.type) {
    case 'add_element':
    case 'update_element':
    case 'delete_element':
    case 'element-update':
    case 'scene-update':
    case 'scene-delta': {
      const result = applyRemoteSceneMessage(room, msg as unknown as Record<string, unknown>);
      if (result.changed && result.delta) broadcast(room, result.delta, undefined);
      break;
    }
    case 'cursor_move':
      broadcast(room, msg, undefined);
      break;
    default:
      break;
  }
}

function handleRoomOwnershipLost(roomId: string): void {
  const room = rooms.get(roomId);
  for (const client of wss.clients) {
    if (wsToRoomMap.get(client) === roomId) client.close(4010, 'Room moved to another instance');
  }
  if (!room) {
    roomLastEmptyAt.delete(roomId);
    return;
  }
  for (const user of room.users.values()) {
    send(user.ws, {
      type: 'error',
      code: 'room_ownership_lost',
      message: 'This room moved to another server. Reconnect to continue editing.',
    });
  }
  room.users.clear();
  room.cursors.clear();
  room.elementLocks.clear();
  room.viewports.clear();
  room.following.clear();
  rooms.delete(roomId);
  roomLastEmptyAt.delete(roomId);
  const pendingSave = saveTimeouts.get(roomId);
  if (pendingSave) clearTimeout(pendingSave);
  saveTimeouts.delete(roomId);
  if (isRedisAvailable()) {
    void Promise.resolve(unsubscribeFromRoom(roomId)).catch(() => undefined);
  }
  logger.warn({ event: 'ws_room_quiesced', roomId });
}

onRoomOwnershipLost(handleRoomOwnershipLost);

const configuredWsPort = Number(process.env.PORT ?? env.WS_PORT);
const WS_PORT =
  Number.isInteger(configuredWsPort) && configuredWsPort >= 0 ? configuredWsPort : 3001;
const HEARTBEAT_INTERVAL_MS = 30_000;
const PERIODIC_SAVE_INTERVAL_MS = Number(process.env.PERIODIC_SAVE_INTERVAL_MS) || 15_000;
let shuttingDown = false;

export const server = createServer(async (req, res) => {
  const noStore = { 'Cache-Control': 'no-store' };
  if (req.url === '/live') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...noStore });
    res.end(JSON.stringify({ status: 'ok', uptime: process.uptime(), ts: Date.now() }));
  } else if (req.url === '/health') {
    try {
      await db.$queryRaw`SELECT 1`;
      res.writeHead(200, { 'Content-Type': 'application/json', ...noStore });
      res.end(
        JSON.stringify({
          status: 'ok',
          uptime: process.uptime(),
          memoryMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
          ts: Date.now(),
        })
      );
    } catch {
      res.writeHead(503, { 'Content-Type': 'application/json', ...noStore });
      res.end(JSON.stringify({ status: 'error', message: 'Database unreachable', ts: Date.now() }));
    }
  } else if (req.url === '/metrics') {
    const metricsToken = process.env.METRICS_TOKEN;
    if (!metricsToken) {
      if (process.env.NODE_ENV === 'production') {
        res.writeHead(404, noStore);
        res.end();
        return;
      }
    } else {
      const auth = req.headers.authorization;
      if (auth !== `Bearer ${metricsToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json', ...noStore });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    let totalUsers = 0;
    for (const room of rooms.values()) {
      totalUsers += room.users.size;
    }
    res.writeHead(200, { 'Content-Type': 'application/json', ...noStore });
    res.end(
      JSON.stringify({
        uptime: process.uptime(),
        activeRooms: rooms.size,
        activeConnections: wss.clients.size,
        totalUsers,
        memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      })
    );
  } else {
    res.writeHead(404, noStore);
    res.end();
  }
});

server.on('error', err => {
  logger.error({ event: 'ws_http_server_error', err });
  process.exit(1);
});

const ALLOWED_ORIGINS = parseAllowedOrigins([
  env.FRONTEND_URL,
  env.NEXT_PUBLIC_APP_URL,
  process.env.NEXT_PUBLIC_APP_URL,
]);

if (process.env.NODE_ENV !== 'production' && !ALLOWED_ORIGINS.includes('http://localhost:3000')) {
  ALLOWED_ORIGINS.push('http://localhost:3000');
}

export const wss = new WebSocketServer({
  server,
  maxPayload: MAX_MESSAGE_BYTES,
  verifyClient: (
    { origin }: { origin: string },
    cb: (result: boolean, code?: number, message?: string) => void
  ) => {
    if (!origin) {
      logger.warn({ event: 'ws_origin_rejected', reason: 'no_origin' });
      return cb(false, 403, 'Forbidden');
    }
    const allowed = ALLOWED_ORIGINS.some(o => origin === o);
    if (allowed) return cb(true);
    logger.warn({ event: 'ws_origin_rejected', origin });
    cb(false, 403, 'Forbidden');
  },
});

wss.on('error', err => {
  logger.error({ event: 'ws_server_error', err });
});

wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
  ws.on('error', err => {
    logger.warn({
      event: 'ws_socket_error',
      code: (err as { code?: unknown }).code,
      error: err instanceof Error ? err.message : String(err),
    });
  });
  void handleConnection(ws, req);
});

async function handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
  try {
    await onConnection(ws, req);
  } catch (err) {
    logger.error({ event: 'ws_connection_setup_failed', err });
    Sentry.captureException(err);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(1011, 'Connection setup failed');
    }
  }
}

async function onConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
  if (shuttingDown) {
    ws.close(1012, 'Server restarting');
    return;
  }
  if (wss.clients.size > MAX_CONNECTIONS) {
    ws.close(1013, 'Server busy');
    return;
  }
  const earlyMessages: { raw: Buffer; isBinary: boolean }[] = [];
  let earlyMessageBytes = 0;
  const onEarlyMessage = (raw: Buffer, isBinary: boolean) => {
    if (
      earlyMessages.length >= 100 ||
      earlyMessageBytes + raw.byteLength > MAX_EARLY_BUFFER_BYTES
    ) {
      ws.close(4000, 'Message queue exceeded');
      return;
    }
    earlyMessageBytes += raw.byteLength;
    earlyMessages.push({ raw, isBinary });
  };
  ws.on('message', onEarlyMessage);

  const ticket = resolveTicketFromUrl(req.url, req.headers.host);
  if (!ticket) {
    ws.off('message', onEarlyMessage);
    ws.close(4001, 'Authentication required');
    logger.warn({ event: 'ws_auth_rejected', reason: 'no_ticket' });
    return;
  }

  const ticketPrincipal = await validateTicket(ticket);

  if (ws.readyState !== WebSocket.OPEN) {
    ws.off('message', onEarlyMessage);
    return;
  }
  if (!ticketPrincipal) {
    ws.off('message', onEarlyMessage);
    ws.close(4001, 'Authentication required');
    logger.warn({ event: 'ws_auth_rejected', reason: 'invalid_ticket' });
    return;
  }
  const principal = ticketPrincipal;

  const authUserId = principal.kind === 'user' ? principal.userId : null;
  const rateLimitIdentity =
    principal.kind === 'user' ? principal.userId : `share:${principal.fileId}:${principal.token}`;
  setRateLimitIdentity(ws, rateLimitIdentity);

  const session = createConnectionSession({
    ws,
    principal,
    authUserId,
    onFanOut: handleRedisMessage,
  });

  ws.on('pong', () => {
    const user = (ws as WebSocket & { __user?: UserConnection }).__user;
    if (user) user.isAlive = true;
  });

  const handleMessage = createMessageHandler({
    ws,
    session,
    isShuttingDown: () => shuttingDown,
  });

  let messageQueue = Promise.resolve();
  let queuedMessages = 0;
  let queuedMessageBytes = 0;
  const MAX_QUEUED_MESSAGES = 100;
  ws.on('message', (raw: Buffer, isBinary: boolean) => {
    if (
      queuedMessages >= MAX_QUEUED_MESSAGES ||
      queuedMessageBytes + raw.byteLength > MAX_SERIALIZED_QUEUE_BYTES
    ) {
      ws.close(4000, 'Message queue exceeded');
      return;
    }
    queuedMessages += 1;
    queuedMessageBytes += raw.byteLength;
    messageQueue = messageQueue
      .then(async () => {
        if (ws.readyState === WebSocket.OPEN) await handleMessage(raw, isBinary);
      })
      .catch(err => {
        logger.error({ event: 'ws_message_queue_error', err });
        Sentry.captureException(err);
      })
      .finally(() => {
        queuedMessages -= 1;
        queuedMessageBytes -= raw.byteLength;
      });
  });

  ws.off('message', onEarlyMessage);
  for (const { raw, isBinary } of earlyMessages.splice(0)) {
    ws.emit('message', raw, isBinary);
  }

  ws.on('close', () => {
    removeRateLimitIdentity(ws);
    session.dispose();
  });
}

const heartbeat = setInterval(() => {
  runHeartbeatTick(wss.clients);
}, HEARTBEAT_INTERVAL_MS);
heartbeat.unref();

const AUTHORIZATION_SWEEP_INTERVAL_MS = 15_000;
const authorizationSweep = setInterval(() => {
  runAuthorizationSweep();
}, AUTHORIZATION_SWEEP_INTERVAL_MS);
authorizationSweep.unref();

const periodicSave = setInterval(() => {
  void runPeriodicSave();
}, PERIODIC_SAVE_INTERVAL_MS);
periodicSave.unref();

const LOCK_SWEEP_INTERVAL_MS = 5_000;

const lockSweep = setInterval(() => {
  runLockSweep();
}, LOCK_SWEEP_INTERVAL_MS);
lockSweep.unref();

const RECONCILIATION_INTERVAL_MS = 60_000;

const reconciliation = setInterval(() => {
  void runReconciliation();
}, RECONCILIATION_INTERVAL_MS);
reconciliation.unref();

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeat);
  clearInterval(periodicSave);
  clearInterval(lockSweep);
  clearInterval(reconciliation);
  clearInterval(authorizationSweep);

  const httpClosePromise = new Promise<void>(resolve => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });

  const savePromises: Promise<void>[] = [];
  const savedRoomIds = new Set<string>();
  let saveFailed = false;

  const settleOutcome = (roomId: string, outcome: PersistOutcome): void => {
    if (outcome !== 'saved' && outcome !== 'clean') {
      saveFailed = true;
      logger.error({ event: 'shutdown_save_failure', roomId });
    }
  };
  for (const [roomId, timeout] of saveTimeouts.entries()) {
    clearTimeout(timeout);
    const room = rooms.get(roomId);
    if (room) {
      savedRoomIds.add(roomId);
      savePromises.push(
        awaitSettledPersist(roomId).then(outcome => settleOutcome(roomId, outcome))
      );
    }
  }

  for (const [roomId, room] of rooms.entries()) {
    if (!savedRoomIds.has(roomId) && room.dirty) {
      savePromises.push(
        awaitSettledPersist(roomId).then(outcome => settleOutcome(roomId, outcome))
      );
    }
  }

  const SHUTDOWN_TIMEOUT_MS = 10_000;
  const timeout = new Promise<boolean>(resolve => {
    setTimeout(() => {
      logger.error({ event: 'shutdown_timeout' });
      resolve(false);
    }, SHUTDOWN_TIMEOUT_MS);
  });
  const savesCompleted = await Promise.race([Promise.all(savePromises).then(() => true), timeout]);
  if (!savesCompleted) saveFailed = true;

  for (const client of wss.clients) client.close(1001, 'Server shutting down');
  await Promise.race([
    new Promise<void>(resolve => wss.close(() => resolve())),
    new Promise<void>(resolve => setTimeout(resolve, 2_000)),
  ]);
  await httpClosePromise;
  await releaseAllRooms();
  await db.$disconnect();
  logger.info({ event: 'ws_server_shutdown', saveFailed });
  process.exit(saveFailed ? 1 : 0);
}

export async function stopForTests(): Promise<void> {
  clearInterval(heartbeat);
  clearInterval(periodicSave);
  clearInterval(lockSweep);
  clearInterval(reconciliation);
  clearInterval(authorizationSweep);
  for (const client of wss.clients) client.terminate();
  await new Promise<void>(resolve => {
    if (!wss) {
      resolve();
      return;
    }
    wss.close(() => resolve());
  });
  if (server.listening) {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  rooms.clear();
  saveTimeouts.forEach(timeout => clearTimeout(timeout));
  saveTimeouts.clear();
  roomLastEmptyAt.clear();
  userToRoomMap.clear();
  wsToRoomMap.clear();
  await releaseAllRooms();
  await db.$disconnect();
  shuttingDown = false;
}

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});

if (process.env.NODE_ENV !== 'test' || process.env.RUN_WS_INTEGRATION === 'true') {
  start()
    .then(() => {
      server.listen(WS_PORT, () => {
        logger.info({ event: 'websocket_server_started', port: WS_PORT });
      });
    })
    .catch((err: unknown) => {
      logger.error({ event: 'websocket_server_start_failed', err });
      process.exit(1);
    });
}
