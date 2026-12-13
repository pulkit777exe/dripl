import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signToken } from '@dripl/utils/auth';
import { db, initializeDb } from '@dripl/db';
import * as store from '../../app/api/canvas/snapshots/_lib/snapshotStore';
import {
  MAX_SNAPSHOT_BYTES,
  SNAPSHOT_TTL_MS,
} from '../../app/api/canvas/snapshots/_lib/snapshotStore';

const run = process.env.RUN_DB_INTEGRATION === 'true';
const describeDb = run ? describe : describe.skip;

const element = {
  id: 'db-snapshot-element',
  type: 'rectangle' as const,
  x: 0,
  y: 0,
  width: 20,
  height: 20,
};

const canvasIds: string[] = [];

const JWT_SECRET = 'test-jwt-secret-for-snapshot-db-tests';
vi.stubEnv('JWT_SECRET', JWT_SECRET);

function tokenFor(userId: string): string {
  return signToken(userId, 0);
}

const OWNER_ID = 'db-test-owner';
const OTHER_USER_ID = 'db-test-other-user';

const userIds = [OWNER_ID, OTHER_USER_ID];
const fileIds: string[] = [];

function post(data: string, canvasId: string | undefined, ip: string, userId: string = OWNER_ID) {
  return new NextRequest('http://localhost:3000/api/canvas/snapshots', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:3000',
      'x-forwarded-for': ip,
      cookie: `dripl-session=${tokenFor(userId)}`,
    },
    body: JSON.stringify({ data, ...(canvasId === undefined ? {} : { canvasId }) }),
  });
}

function read(id: string) {
  return routes.byId.GET(new Request('http://localhost:3000/api/canvas/snapshots/' + id), {
    params: Promise.resolve({ id }),
  });
}

function list(canvasId: string, ip: string) {
  return routes.collection.GET(
    new NextRequest(`http://localhost:3000/api/canvas/snapshots?canvasId=${canvasId}`, {
      headers: { 'x-forwarded-for': ip, cookie: `dripl-session=${tokenFor(OWNER_ID)}` },
    })
  );
}

let routes: {
  collection: typeof import('../../app/api/canvas/snapshots/route');
  byId: typeof import('../../app/api/canvas/snapshots/[id]/route');
  rateLimit: typeof import('../../app/api/canvas/snapshots/_lib/snapshotRateLimit');
};

describeDb('canvas snapshot routes against PostgreSQL', () => {
  beforeAll(async () => {
    vi.stubEnv('TRUST_PROXY', 'true');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    await initializeDb();
    for (const id of userIds) {
      await db.user.upsert({
        where: { id },
        update: {},
        create: { id, email: `${id}@dripl.test`, name: id },
      });
    }
    routes = {
      collection: await import('../../app/api/canvas/snapshots/route'),
      byId: await import('../../app/api/canvas/snapshots/[id]/route'),
      rateLimit: await import('../../app/api/canvas/snapshots/_lib/snapshotRateLimit'),
    };
  }, 30_000);

  afterAll(async () => {
    await db.canvasSnapshot.deleteMany({
      where: { canvasId: { in: canvasIds } },
    });
    await db.file.deleteMany({ where: { id: { in: fileIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    routes.rateLimit.clearSnapshotRateLimitState();
  });

  afterEach(() => {
    routes.rateLimit.clearSnapshotRateLimitState();
  });

  async function scope(userId: string = OWNER_ID): Promise<{ canvasId: string; ip: string }> {
    const file = await db.file.create({
      data: { id: `db-canvas-${randomUUID()}`, name: 'scoped canvas', userId },
      select: { id: true },
    });
    canvasIds.push(file.id);
    fileIds.push(file.id);
    return { canvasId: file.id, ip: `10.0.0.${(canvasIds.length % 250) + 1}` };
  }

  it('persists a posted snapshot as a row and reads it back through the route', async () => {
    const { canvasId, ip } = await scope();
    const created = await routes.collection.POST(post(JSON.stringify([element]), canvasId, ip));
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    const row = await db.canvasSnapshot.findUnique({ where: { id } });
    expect(row?.canvasId).toBe(canvasId);
    expect(row?.expiresAt.getTime()).toBe((row?.createdAt.getTime() ?? 0) + SNAPSHOT_TTL_MS);
    expect(JSON.parse(row?.data ?? '[]')).toHaveLength(1);

    const response = await read(id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const payload = (await response.json()) as { data: string };
    expect(JSON.parse(payload.data)[0]).toMatchObject({ id: element.id, type: 'rectangle' });
  });

  it('answers an id that was never written with the not-found response', async () => {
    const response = await read(randomUUID());
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'Snapshot not found.' });
  });

  it('rejects an expired snapshot and only reclaims the row on a later write', async () => {
    const { canvasId, ip } = await scope();
    const created = await routes.collection.POST(post(JSON.stringify([element]), canvasId, ip));
    const { id } = (await created.json()) as { id: string };

    await db.canvasSnapshot.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    expect((await read(id)).status).toBe(404);

    expect(await db.canvasSnapshot.findUnique({ where: { id } })).not.toBeNull();

    const listed = (await (await list(canvasId, ip)).json()) as { snapshots: unknown[] };
    expect(listed.snapshots).toEqual([]);
    expect(await db.canvasSnapshot.findUnique({ where: { id } })).not.toBeNull();

    store.resetSnapshotSweepState();
    const next = await routes.collection.POST(post(JSON.stringify([element]), canvasId, ip));
    expect(next.status).toBe(200);
    expect(await db.canvasSnapshot.findUnique({ where: { id } })).toBeNull();
  });

  it('lists one canvas newest-first and never another canvas snapshots', async () => {
    const { canvasId, ip } = await scope();
    const other = await scope();
    const scene = JSON.stringify([element]);

    const first = (await (await routes.collection.POST(post(scene, canvasId, ip))).json()) as {
      id: string;
    };
    await new Promise(done => setTimeout(done, 5));
    const second = (await (await routes.collection.POST(post(scene, canvasId, ip))).json()) as {
      id: string;
    };
    await routes.collection.POST(post(scene, other.canvasId, ip));

    const response = await list(canvasId, ip);
    const body = (await response.json()) as {
      snapshots: Array<{ id: string; canvasId: string; createdAt: number; expiresAt: number }>;
    };
    expect(body.snapshots.map(snapshot => snapshot.id)).toEqual([second.id, first.id]);
    for (const snapshot of body.snapshots) {
      expect(snapshot.canvasId).toBe(canvasId);
      expect(snapshot).not.toHaveProperty('data');
    }

    const foreign = (await (await list(other.canvasId, ip)).json()) as {
      snapshots: Array<{ id: string }>;
    };
    expect(foreign.snapshots.map(snapshot => snapshot.id)).not.toContain(first.id);
  });

  it('refuses a canvas owned by another user, indistinguishably from one that does not exist', async () => {
    const { ip } = await scope();
    const othersCanvas = await scope(OTHER_USER_ID);
    const created = await routes.collection.POST(
      post(JSON.stringify([element]), othersCanvas.canvasId, ip, OTHER_USER_ID)
    );
    expect(created.status).toBe(200);
    const { id } = (await created.json()) as { id: string };

    const foreignList = await list(othersCanvas.canvasId, ip);
    const foreignPost = await routes.collection.POST(
      post(JSON.stringify([element]), othersCanvas.canvasId, ip)
    );
    const missingList = await list(randomUUID(), ip);

    expect(foreignList.status).toBe(403);
    expect(foreignPost.status).toBe(403);
    expect(await missingList.text()).toBe(await foreignList.clone().text());
    expect(await foreignPost.text()).toBe(await foreignList.clone().text());

    expect(await db.canvasSnapshot.count({ where: { canvasId: othersCanvas.canvasId } })).toBe(1);
    expect((await read(id)).status).toBe(200);
  });

  it('refuses an unauthenticated list before the database is consulted', async () => {
    const { canvasId, ip } = await scope();
    const response = await routes.collection.GET(
      new NextRequest(`http://localhost:3000/api/canvas/snapshots?canvasId=${canvasId}`, {
        headers: { 'x-forwarded-for': ip },
      })
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Authentication required.' });
  });

  it('partitions the capacity budget in real SQL, not just in the fake', async () => {
    const { canvasId } = await scope();
    const scene = JSON.stringify([element]);

    expect((await store.createSnapshot({ data: scene, canvasId })).status).toBe('created');
    for (let i = 0; i < store.MAX_ANONYMOUS_SNAPSHOTS; i += 1) {
      await store.createSnapshot({ data: scene });
    }

    expect((await store.createSnapshot({ data: scene })).status).toBe('capacity');
    expect((await store.createSnapshot({ data: scene, canvasId })).status).toBe('created');
  });

  it('bounds the stored scene at the size the write path enforces', async () => {
    const { canvasId, ip } = await scope();
    const created = await routes.collection.POST(post(JSON.stringify([element]), canvasId, ip));
    const { id } = (await created.json()) as { id: string };

    await expect(
      db.canvasSnapshot.update({
        where: { id },
        data: { data: 'x'.repeat(MAX_SNAPSHOT_BYTES + 1) },
      })
    ).rejects.toThrow(/CanvasSnapshot_data_bytes/);

    const constraints = await db.$queryRaw<Array<{ definition: string }>>`
      SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conname = 'CanvasSnapshot_data_bytes'
    `;
    expect(constraints).toHaveLength(1);
    expect(constraints[0]?.definition).toContain(`octet_length(data) <= ${MAX_SNAPSHOT_BYTES}`);
  });
});
