import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureUserTicket } from './fixtureUserTicket';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import { validateMessageSize } from '../validation';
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

type MockedPrincipal =
  | ReturnType<typeof fixtureUserTicket>
  | { kind: 'share'; fileId: string; token: string; permission: 'view' | 'edit' }
  | null;
const validateTicket = vi.fn(
  async (ticket: string): Promise<ReturnType<typeof fixtureUserTicket>> => fixtureUserTicket(ticket)
);
vi.mock('../auth', async importOriginal => {
  const actual = await importOriginal<typeof import('../auth')>();
  return { ...actual, validateTicket, isUserSessionCurrent: async () => true };
});

type Message = Record<string, unknown>;

let server: import('node:http').Server;
let stopForTests: () => Promise<void>;
let port: number;
let roomState: typeof import('../rooms');

function open(port: number, ticket: string, origin = 'http://localhost:3000'): Promise<WebSocket> {
  const client = new WebSocket(`ws://127.0.0.1:${port}/?ticket=${ticket}`, {
    headers: { Origin: origin },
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

function waitForClose(client: WebSocket, timeoutMs = 5_000): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for close')), timeoutMs);
    client.once('close', code => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

function recordMessages(client: WebSocket): Message[] {
  const seen: Message[] = [];
  client.on('message', raw => {
    try {
      seen.push(JSON.parse(raw.toString()) as Message);
    } catch {
      /* non-JSON frame */
    }
  });
  return seen;
}

async function join(client: WebSocket, roomId: string, displayName = 'A'): Promise<Message> {
  const sync = waitFor(client, message => message.type === 'sync_room_state');
  client.send(JSON.stringify({ type: 'join', roomId, displayName, color: '#123456' }));
  return sync;
}

const rect = (id: string) => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  version: 1,
  versionNonce: 1,
});

describe('dispatch prologue', () => {
  beforeAll(async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('RUN_WS_INTEGRATION', 'true');
    vi.stubEnv('DATABASE_URL', 'postgres://test:test@127.0.0.1:5432/test');
    vi.stubEnv('INTERNAL_SECRET', 'ws-guards-internal');
    vi.stubEnv('HTTP_SERVER_URL', 'http://127.0.0.1:3999');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('WS_PORT', '0');
    vi.stubEnv('PORT', '0');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    vi.resetModules();

    const module = await import('../index');
    server = module.server;
    stopForTests = module.stopForTests;
    roomState = await import('../rooms');
    if (!server.listening) await once(server, 'listening');
    port = (server.address() as AddressInfo).port;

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

  beforeEach(() => {
    dbMock.file.findFirst.mockClear();
  });

  describe('HTTP surface', () => {
    it('answers readiness 503 — not 200 — when Postgres is unreachable', async () => {
      dbMock.$queryRaw.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      expect(response.status).toBe(503);
      expect((await response.json()) as Message).toMatchObject({ status: 'error' });
    });

    it('answers readiness 200 once the database answers', async () => {
      dbMock.$queryRaw.mockResolvedValueOnce([{ ok: 1 }]);
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      expect(response.status).toBe(200);
      expect((await response.json()) as Message).toMatchObject({ status: 'ok' });
    });

    it('reports room, connection, and user counts on /metrics', async () => {
      const client = await open(port, 'metrics-user');
      await join(client, 'metrics-room');

      const metrics = (await (await fetch(`http://127.0.0.1:${port}/metrics`)).json()) as Message;
      expect(metrics.activeRooms).toBeGreaterThanOrEqual(1);
      expect(metrics.activeConnections).toBeGreaterThanOrEqual(1);
      expect(metrics.totalUsers).toBeGreaterThanOrEqual(1);
      expect(typeof metrics.uptime).toBe('number');

      client.close();
    });

    it('404s every other path', async () => {
      const response = await fetch(`http://127.0.0.1:${port}/nope`);
      expect(response.status).toBe(404);
    });
  });

  describe('upgrade origin check', () => {
    it('refuses an upgrade with no Origin header', async () => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/?ticket=guards-origin`);
      const error = await once(client, 'error');
      expect((error[0] as Error).message).toContain('403');
    });

    it('refuses an upgrade from an origin that is not the frontend', async () => {
      const [error] = await once(
        new WebSocket(`ws://127.0.0.1:${port}/?ticket=guards-origin`, {
          headers: { Origin: 'http://evil.example' },
        }),
        'error'
      );
      expect((error as Error).message).toContain('403');
    });
  });

  describe('per-frame guards', () => {
    it('refuses a binary frame and leaves the connection usable', async () => {
      const client = await open(port, 'binary-guard');
      const seen = recordMessages(client);
      await join(client, 'binary-room');

      const error = waitFor(client, message => message.type === 'error');
      client.send(Buffer.from(JSON.stringify({ type: 'ping' })), { binary: true });
      expect((await error).message).toMatch(/binary/i);

      const pong = waitFor(client, message => message.type === 'pong');
      client.send(JSON.stringify({ type: 'ping' }));
      await expect(pong).resolves.toBeDefined();
      expect(seen.some(message => message.type === 'sync_room_state')).toBe(true);

      client.close();
    });

    it('drops a frame that is not JSON without closing the socket', async () => {
      const client = await open(port, 'garbage-guard');
      await join(client, 'garbage-room');

      client.send('this is not json');

      const pong = waitFor(client, message => message.type === 'pong');
      client.send(JSON.stringify({ type: 'ping' }));
      await expect(pong).resolves.toBeDefined();
      expect(client.readyState).toBe(WebSocket.OPEN);

      client.close();
    });

    it('drops a well-formed message the schema does not accept', async () => {
      const client = await open(port, 'schema-guard');
      const peer = await open(port, 'schema-guard-peer');
      await join(client, 'schema-room');
      await join(peer, 'schema-room');

      const relayedOnPeer = waitFor(peer, message => message.type === 'scene-delta');
      client.send(
        JSON.stringify({
          type: 'add_element',
          element: { id: 'nan', type: 'rectangle', x: null, y: 0, width: 10, height: 10 },
        })
      );
      client.send(JSON.stringify({ type: 'scene-delta', added: [{ id: 'nan', type: 'nope' }] }));
      client.send(JSON.stringify({ type: 'element-update', element: { id: 'x' } }));
      client.send(JSON.stringify({ type: 'no-such-message' }));
      client.send(JSON.stringify({ type: 'viewport-update', panX: 0, panY: 0, zoom: 0 }));

      await expect(relayedOnPeer).rejects.toThrow(/timed out/);
      expect(roomState.rooms.get('schema-room')?.elements.has('nan')).toBe(false);
      const pong = waitFor(peer, message => message.type === 'pong');
      peer.send(JSON.stringify({ type: 'ping' }));
      await expect(pong).resolves.toBeDefined();

      client.close();
      peer.close();
    });

    it('answers ping before any join, and after leaving', async () => {
      const client = await open(port, 'ping-guard');
      const first = waitFor(client, message => message.type === 'pong');
      client.send(JSON.stringify({ type: 'ping' }));
      await expect(first).resolves.toBeDefined();

      await join(client, 'ping-guard-room');
      client.send(JSON.stringify({ type: 'leave' }));
      await new Promise(resolve => setTimeout(resolve, 50));

      const second = waitFor(client, message => message.type === 'pong');
      client.send(JSON.stringify({ type: 'ping' }));
      await expect(second).resolves.toBeDefined();

      client.close();
    });
  });

  describe('one room per socket', () => {
    it('refuses a join to a second room and keeps applying to the first', async () => {
      const client = await open(port, 'switch-a');
      const peer = await open(port, 'switch-b');
      await join(client, 'switch-first');
      await join(peer, 'switch-first');

      const refusal = waitFor(client, message => message.type === 'error');
      client.send(JSON.stringify({ type: 'join', roomId: 'switch-second', displayName: 'A' }));
      expect((await refusal).message).toMatch(/leave the current room/i);

      const relayed = waitFor(peer, message => message.type === 'scene-delta');
      client.send(JSON.stringify({ type: 'add_element', element: rect('switch-1') }));
      await expect(relayed).resolves.toBeDefined();
      expect(roomState.rooms.get('switch-first')?.elements.has('switch-1')).toBe(true);
      expect(roomState.rooms.has('switch-second')).toBe(false);

      client.close();
      peer.close();
    });

    it('answers a re-join to the same room with silence and no second registration', async () => {
      const client = await open(port, 'rejoin');
      const seen = recordMessages(client);
      const first = await join(client, 'rejoin-room');

      const secondSync = waitFor(client, message => message.type === 'sync_room_state', 400);
      client.send(JSON.stringify({ type: 'join', roomId: 'rejoin-room', displayName: 'A' }));
      await expect(secondSync).rejects.toThrow(/timed out/);

      expect(seen.filter(message => message.type === 'sync_room_state')).toHaveLength(1);
      expect(first.yourUserId).toBe('rejoin');
      expect(roomState.rooms.get('rejoin-room')?.users.size).toBe(1);

      client.close();
    });

    it('closes a second live socket for the same account in one room', async () => {
      const first = await open(port, 'dup-account');
      await join(first, 'dup-room');
      const second = await open(port, 'dup-account');

      const closed = waitForClose(second);
      const refusal = waitFor(second, message => message.type === 'error');
      second.send(JSON.stringify({ type: 'join', roomId: 'dup-room', displayName: 'A' }));
      expect((await refusal).message).toMatch(/already connected/i);
      expect(await closed).toBe(4009);

      expect(roomState.rooms.get('dup-room')?.users.size).toBe(1);
      const pong = waitFor(first, message => message.type === 'pong');
      first.send(JSON.stringify({ type: 'ping' }));
      await expect(pong).resolves.toBeDefined();

      first.close();
    });
  });

  describe('after leaving', () => {
    it('ignores mutations from a socket that left its room', async () => {
      const client = await open(port, 'leave-guard');
      const peer = await open(port, 'leave-guard-peer');
      await join(client, 'leave-room');
      await join(peer, 'leave-room');

      const left = waitFor(peer, message => message.type === 'user-leave');
      client.send(JSON.stringify({ type: 'leave' }));
      await expect(left).resolves.toBeDefined();

      const relayedOnPeer = waitFor(peer, message => message.type === 'scene-delta');
      client.send(JSON.stringify({ type: 'add_element', element: rect('after-leave') }));
      client.send(JSON.stringify({ type: 'delete_element', elementId: 'whatever' }));
      await expect(relayedOnPeer).rejects.toThrow(/timed out/);
      expect(roomState.rooms.get('leave-room')?.elements.has('after-leave')).toBe(false);
      expect(roomState.userToRoomMap.has('leave-guard')).toBe(false);

      client.close();
      peer.close();
    });

    it('lets the socket join another room after leaving', async () => {
      const client = await open(port, 'rejoin-after-leave');
      await join(client, 'leave-first');
      client.send(JSON.stringify({ type: 'leave' }));
      await new Promise(resolve => setTimeout(resolve, 50));

      const second = await join(client, 'leave-second');
      expect(second.roomId).toBe('leave-second');
      expect(roomState.rooms.get('leave-first')?.users.size).toBe(0);
      expect(roomState.rooms.get('leave-second')?.users.size).toBe(1);

      client.close();
    });
  });

  describe('access decisions', () => {
    it('closes a denied join with 4003 and creates no room', async () => {
      dbMock.file.findFirst.mockResolvedValueOnce(null);
      dbMock.canvasRoom.findUnique.mockResolvedValueOnce(null);
      const client = await open(port, 'denied-guard');
      const closed = waitForClose(client);
      client.send(JSON.stringify({ type: 'join', roomId: 'denied-room', displayName: 'A' }));
      expect(await closed).toBe(4003);
      expect(roomState.rooms.has('denied-room')).toBe(false);
    });

    it('treats a share principal as scoped to its own file', async () => {
      (
        validateTicket as unknown as { mockResolvedValueOnce: (v: MockedPrincipal) => void }
      ).mockResolvedValueOnce({
        kind: 'share',
        fileId: 'share-file',
        token: 'tok',
        permission: 'edit',
      });
      const client = await open(port, 'share-principal');
      const closed = waitForClose(client);
      client.send(JSON.stringify({ type: 'join', roomId: 'some-other-file', displayName: 'A' }));
      expect(await closed).toBe(4003);
      expect(roomState.rooms.has('some-other-file')).toBe(false);
    });

    it('serves a view-only share principal but refuses its mutations', async () => {
      dbMock.file.findFirst.mockResolvedValueOnce({
        userId: 'owner',
        teamId: null,
        sharedWith: [],
        team: null,
        shareToken: 'tok',
        sharePermission: 'view',
        shareExpiresAt: null,
      });
      (
        validateTicket as unknown as { mockResolvedValueOnce: (v: MockedPrincipal) => void }
      ).mockResolvedValueOnce({
        kind: 'share',
        fileId: 'view-file',
        token: 'tok',
        permission: 'view',
      });
      const client = await open(port, 'view-principal');
      const sync = waitFor(client, message => message.type === 'sync_room_state');
      client.send(JSON.stringify({ type: 'join', roomId: 'view-file', displayName: 'A' }));
      expect((await sync).readOnly).toBe(true);

      const refusal = waitFor(client, message => message.type === 'error');
      client.send(JSON.stringify({ type: 'add_element', element: rect('viewer-write') }));
      expect((await refusal).message).toMatch(/view-only/i);
      expect(roomState.rooms.get('view-file')?.elements.has('viewer-write')).toBe(false);

      client.close();
    });

    it('refuses a share whose stored permission no longer matches the token', async () => {
      dbMock.file.findFirst.mockResolvedValueOnce({
        userId: 'owner',
        teamId: null,
        sharedWith: [],
        team: null,
        shareToken: 'tok',
        sharePermission: 'edit',
        shareExpiresAt: null,
      });
      (
        validateTicket as unknown as { mockResolvedValueOnce: (v: MockedPrincipal) => void }
      ).mockResolvedValueOnce({
        kind: 'share',
        fileId: 'escalated-file',
        token: 'tok',
        permission: 'view',
      });
      const client = await open(port, 'escalated-principal');
      const closed = waitForClose(client);
      client.send(JSON.stringify({ type: 'join', roomId: 'escalated-file', displayName: 'A' }));
      expect(await closed).toBe(4003);
    });

    it('refuses an expired share', async () => {
      dbMock.file.findFirst.mockResolvedValueOnce({
        userId: 'owner',
        teamId: null,
        sharedWith: [],
        team: null,
        shareToken: 'tok',
        sharePermission: 'edit',
        shareExpiresAt: new Date(Date.now() - 60_000),
      });
      (
        validateTicket as unknown as { mockResolvedValueOnce: (v: MockedPrincipal) => void }
      ).mockResolvedValueOnce({
        kind: 'share',
        fileId: 'expired-file',
        token: 'tok',
        permission: 'edit',
      });
      const client = await open(port, 'expired-principal');
      const closed = waitForClose(client);
      client.send(JSON.stringify({ type: 'join', roomId: 'expired-file', displayName: 'A' }));
      expect(await closed).toBe(4003);
    });

    it('refuses a share whose token was rotated', async () => {
      dbMock.file.findFirst.mockResolvedValueOnce({
        userId: 'owner',
        teamId: null,
        sharedWith: [],
        team: null,
        shareToken: 'rotated-token',
        sharePermission: 'edit',
        shareExpiresAt: null,
      });
      (
        validateTicket as unknown as { mockResolvedValueOnce: (v: MockedPrincipal) => void }
      ).mockResolvedValueOnce({
        kind: 'share',
        fileId: 'rotated-file',
        token: 'stale-token',
        permission: 'edit',
      });
      const client = await open(port, 'rotated-principal');
      const closed = waitForClose(client);
      client.send(JSON.stringify({ type: 'join', roomId: 'rotated-file', displayName: 'A' }));
      expect(await closed).toBe(4003);
    });
  });

  describe('message size bound', () => {
    it('names the byte limit it enforces', () => {
      expect(validateMessageSize(JSON.stringify({ type: 'ping' })).valid).toBe(true);
      const oversized = validateMessageSize('x'.repeat(MAX_MESSAGE_BYTES + 1));
      expect(oversized.valid).toBe(false);
      expect(oversized.error).toContain(String(MAX_MESSAGE_BYTES));
    });
  });
});
