import { randomUUID } from 'crypto';
import { initializeDb } from '@dripl/db';

export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

export const MAX_OWNED_SNAPSHOTS_PER_CANVAS = 100;
export const MAX_ANONYMOUS_SNAPSHOTS = 500;
export const SNAPSHOT_TTL_MS = 60 * 60 * 1000;

export const MAX_CANVAS_ID_LENGTH = 200;

const SNAPSHOT_SWEEP_INTERVAL_MS = 60 * 1000;

let lastSweepAt = 0;

export function isSnapshotId(value: string): boolean {
  return /^[0-9a-f-]{1,80}$/i.test(value);
}

export interface SnapshotSummary {
  id: string;
  canvasId: string;
  createdAt: number;
  expiresAt: number;
}

export type CreateSnapshotResult = { status: 'created'; id: string } | { status: 'capacity' };

async function sweepExpired(now: Date): Promise<void> {
  if (now.getTime() - lastSweepAt < SNAPSHOT_SWEEP_INTERVAL_MS) return;
  lastSweepAt = now.getTime();
  try {
    const client = await initializeDb();
    await client.canvasSnapshot.deleteMany({ where: { expiresAt: { lte: now } } });
  } catch {
    /* best-effort cleanup */
  }
}

export function resetSnapshotSweepState(): void {
  lastSweepAt = 0;
}

export async function createSnapshot(input: {
  data: string;
  canvasId?: string;
}): Promise<CreateSnapshotResult> {
  const client = await initializeDb();
  const now = new Date();
  await sweepExpired(now);

  if (input.canvasId !== undefined) {
    const owned = await client.canvasSnapshot.count({
      where: { canvasId: input.canvasId, expiresAt: { gt: now } },
    });
    if (owned >= MAX_OWNED_SNAPSHOTS_PER_CANVAS) return { status: 'capacity' };
  } else {
    const anonymous = await client.canvasSnapshot.count({
      where: { canvasId: null, expiresAt: { gt: now } },
    });
    if (anonymous >= MAX_ANONYMOUS_SNAPSHOTS) return { status: 'capacity' };
  }

  const id = randomUUID();
  await client.canvasSnapshot.create({
    data: {
      id,
      data: input.data,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SNAPSHOT_TTL_MS),
      ...(input.canvasId !== undefined ? { canvasId: input.canvasId } : {}),
    },
  });
  return { status: 'created', id };
}

export async function readSnapshotData(id: string): Promise<string | null> {
  const client = await initializeDb();
  const row = await client.canvasSnapshot.findFirst({
    where: { id, expiresAt: { gt: new Date() } },
    select: { data: true },
  });
  return row?.data ?? null;
}

export async function listSnapshotSummaries(canvasId: string): Promise<SnapshotSummary[]> {
  const client = await initializeDb();
  const rows = await client.canvasSnapshot.findMany({
    where: { canvasId, expiresAt: { gt: new Date() } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, canvasId: true, createdAt: true, expiresAt: true },
  });

  return rows.map(row => ({
    id: row.id,
    canvasId: row.canvasId ?? canvasId,
    createdAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
  }));
}
