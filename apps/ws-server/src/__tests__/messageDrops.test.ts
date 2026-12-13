import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fixtureUserTicket } from './fixtureUserTicket';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { MAX_MESSAGE_BYTES } from '@dripl/common';

const dbMock = {
  initializeDb: vi.fn().mockResolvedValue(undefined),
  $disconnect: vi.fn().mockResolvedValue(undefined),
  $queryRaw: vi.fn().mockResolvedValue([{ ok: 1 }]),
  file: {
    findFirst: vi.fn(),
    findUnique: vi.fn().mockResolvedValue(null),
    updateManyAndReturn: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
  },
  canvasRoom: {
    findUnique: vi.fn().mockResolvedValue(null),
    updateManyAndReturn: vi.fn().mockResolvedValue([{ updatedAt: new Date() }]),
  },
};

vi.mock('@dripl/db', () => ({ db: dbMock, initializeDb: dbMock.initializeDb }));

vi.mock('../redis', () => ({
  acquireRoomLease: vi.fn(async () => 'acquired' as const),
  renewRoomLease: vi.fn(async () => 'renewed' as const),
  releaseRoomLease: vi.fn(async () => 'released' as const),
  isRedisAvailable: () => false,
  subscribeToRoom: vi.fn(),
  unsubscribeFromRoom: vi.fn(),
  publishToRoom: vi.fn(async () => undefined),
}));

const validateTicket = vi.fn(async (ticket: string) => fixtureUserTicket(ticket));
vi.mock('../auth', async importOriginal => {
  const actual = await importOriginal<typeof import('../auth')>();
  return { ...actual, validateTicket, isUserSessionCurrent: async () => true };
});

type Message = Record<string, unknown>;

let stopForTests: () => Promise<void>;
let port: number;
let roomState: typeof import('../rooms');

function open(ticket: string): Promise<WebSocket> {
  const client = new WebSocket(`ws://127.0.0.1:${port}/?ticket=${ticket}`, {
    headers: { Origin: 'http://localhost:3000' },
  });
  return once(client, 'open').then(() => client);
}

function waitFor(
  client: WebSocket,
  predicate: (message: Message) => boolean,
  timeoutMs = 3_000
): Promise<Message> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off('message', onMessage);
      reject(new Error('timed out waiting for a message'));
    }, timeoutMs);
    const onMessage = (raw: Buffer) => {
      const message = JSON.parse(raw.toString()) as Message;
      if (!predicate(message)) return;
      clearTimeout(timer);
      client.off('message', onMessage);
      resolve(message);
    };
    client.on('message', onMessage);
  });
}

describe('message drops and liveness', () => {
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('RUN_WS_INTEGRATION', 'true');
    vi.stubEnv('DATABASE_URL', 'postgres://test:test@127.0.0.1:5432/test');
    vi.stubEnv('INTERNAL_SECRET', 'ws-drops-internal');
    vi.stubEnv('HTTP_SERVER_URL', 'http://127.0.0.1:3999');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('WS_PORT', '0');
    vi.stubEnv('PORT', '0');
    vi.stubEnv('ACCESS_RECHECK_THROTTLE_MS', '1');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.resetModules();

    const module = await import('../index');
    stopForTests = module.stopForTests;
    roomState = await import('../rooms');
    if (!module.server.listening) await once(module.server, 'listening');
    port = (module.server.address() as AddressInfo).port;

    dbMock.file.findFirst.mockImplementation(async (args: unknown) => {
      const id = (args as { where: { id: string } }).where.id;
      return {
        userId: id,
        teamId: null,
        sharedWith: [],
        team: { members: [{ userId: id }] },
        sharePermission: null,
        shareExpiresAt: null,
      };
    });
  }, 30_000);

  afterAll(async () => {
    await stopForTests?.();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe('the application-level size bound', () => {
    it('refuses a payload the transport let through', async () => {
      const { validateMessageSize } = await import('../validation');
      expect(validateMessageSize('x'.repeat(MAX_MESSAGE_BYTES)).valid).toBe(true);
      const refused = validateMessageSize('x'.repeat(MAX_MESSAGE_BYTES + 1));
      expect(refused.valid).toBe(false);
      expect(refused.error).toBe(
        `Message too large (${MAX_MESSAGE_BYTES + 1} bytes, max ${MAX_MESSAGE_BYTES})`
      );
      expect(validateMessageSize(JSON.stringify({ type: 'ping' })).valid).toBe(true);
    });
  });

  describe('the allowed re-check', () => {
    it('keeps a healthy editor connected across repeated revalidations', async () => {
      const client = await open('recheck-ok');
      const sync = waitFor(client, message => message.type === 'sync_room_state');
      client.send(JSON.stringify({ type: 'join', roomId: 'recheck-room', displayName: 'A' }));
      await sync;
      let closed: number | undefined;
      client.on('close', code => {
        closed = code;
      });

      dbMock.file.findFirst.mockClear();
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => setTimeout(resolve, 5));
        const pong = waitFor(client, message => message.type === 'pong');
        client.send(
          JSON.stringify({
            type: 'add_element',
            element: {
              id: `recheck-${i}`,
              type: 'rectangle',
              x: i,
              y: 0,
              width: 10,
              height: 10,
              version: 1,
              versionNonce: 1,
            },
          })
        );
        client.send(JSON.stringify({ type: 'ping' }));
        await pong;
      }

      expect(roomState.rooms.get('recheck-room')?.elements.size).toBe(4);
      expect(closed).toBeUndefined();
      expect(client.readyState).toBe(WebSocket.OPEN);
      expect(dbMock.file.findFirst.mock.calls.length).toBeGreaterThanOrEqual(4);

      client.close();
    });
  });

  describe('liveness', () => {
    it('recovers a socket that answers the heartbeat ping', async () => {
      const client = await open('liveness');
      const sync = waitFor(client, message => message.type === 'sync_room_state');
      client.send(JSON.stringify({ type: 'join', roomId: 'liveness-room', displayName: 'A' }));
      await sync;

      const { runHeartbeatTick } = await import('../lifecycle');
      const { wss } = await import('../index');
      const room = roomState.rooms.get('liveness-room');
      if (!room) throw new Error('room missing');
      const user = room.users.get('liveness');
      if (!user) throw new Error('user not registered');

      runHeartbeatTick(wss.clients);
      expect(user.isAlive).toBe(false);
      expect(room.users.get('liveness')).toBe(user);
      expect(client.readyState).toBe(WebSocket.OPEN);

      await vi.waitFor(() => {
        expect(user.isAlive).toBe(true);
      });

      runHeartbeatTick(wss.clients);
      expect(user.isAlive).toBe(false);
      await vi.waitFor(() => {
        expect(user.isAlive).toBe(true);
      });
      expect(client.readyState).toBe(WebSocket.OPEN);
      expect(room.users.get('liveness')).toBe(user);

      client.close();
    });
  });
});
