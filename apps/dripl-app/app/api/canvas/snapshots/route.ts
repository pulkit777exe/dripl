import { NextRequest, NextResponse } from 'next/server';
import { DriplElementSchema, MAX_SCENE_ELEMENTS } from '@dripl/common';
import { z } from 'zod';
import { readRequestBody, RequestBodyTooLargeError } from '@/lib/server/requestBody';
import { hasAllowedOrigin } from '@/lib/server/origin';
import {
  MAX_CANVAS_ID_LENGTH,
  MAX_SNAPSHOT_BYTES,
  createSnapshot,
  listSnapshotSummaries,
} from './_lib/snapshotStore';
import { allowSnapshotRequest } from './_lib/snapshotRateLimit';
import { resolveOwnedCanvasId } from './_lib/snapshotAccess';
import { denySnapshotAccess, getSnapshotCaller, snapshotAccessCheckFailed } from './_lib/session';

async function authorizeCanvas(
  canvasId: string,
  userId: string,
  event: string
): Promise<{ owned: true; canvasId: string } | { owned: false; response: NextResponse }> {
  try {
    const ownedId = await resolveOwnedCanvasId(canvasId, userId);
    if (ownedId === null) {
      return { owned: false, response: denySnapshotAccess(canvasId, userId, event) };
    }
    return { owned: true, canvasId: ownedId };
  } catch {
    return { owned: false, response: snapshotAccessCheckFailed(event, userId) };
  }
}

export async function GET(request: NextRequest) {
  const canvasId = request.nextUrl.searchParams.get('canvasId');
  if (!canvasId || canvasId.length > MAX_CANVAS_ID_LENGTH) {
    return NextResponse.json({ error: 'canvasId query parameter is required.' }, { status: 400 });
  }
  if (!(await allowSnapshotRequest(request))) {
    return NextResponse.json({ error: 'Too many snapshot requests' }, { status: 429 });
  }

  const caller = await getSnapshotCaller(request);
  if (!caller.authorized) return caller.response;

  const access = await authorizeCanvas(canvasId, caller.userId, 'snapshot_list_denied');
  if (!access.owned) return access.response;

  try {
    const snapshots = await listSnapshotSummaries(access.canvasId);
    return NextResponse.json({ snapshots }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Unable to list snapshots.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!hasAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }
  if (!(await allowSnapshotRequest(request))) {
    return NextResponse.json({ error: 'Too many snapshot requests' }, { status: 429 });
  }

  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_SNAPSHOT_BYTES + 16_384) {
    return NextResponse.json({ error: 'Snapshot too large.' }, { status: 413 });
  }

  try {
    const raw = await readRequestBody(request, MAX_SNAPSHOT_BYTES);
    if (new TextEncoder().encode(raw).byteLength > MAX_SNAPSHOT_BYTES) {
      return NextResponse.json({ error: 'Snapshot too large.' }, { status: 413 });
    }
    const body = JSON.parse(raw) as { data?: unknown; canvasId?: unknown };
    if (typeof body?.data !== 'string' || body.data.length === 0) {
      return NextResponse.json({ error: 'Invalid snapshot payload.' }, { status: 400 });
    }
    if (
      body.canvasId !== undefined &&
      (typeof body.canvasId !== 'string' ||
        body.canvasId.length === 0 ||
        body.canvasId.length > MAX_CANVAS_ID_LENGTH)
    ) {
      return NextResponse.json({ error: 'Invalid snapshot payload.' }, { status: 400 });
    }

    let scopedCanvasId: string | undefined;
    if (typeof body.canvasId === 'string') {
      const caller = await getSnapshotCaller(request);
      if (!caller.authorized) return caller.response;

      const access = await authorizeCanvas(body.canvasId, caller.userId, 'snapshot_create_denied');
      if (!access.owned) return access.response;
      scopedCanvasId = access.canvasId;
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(body.data);
    } catch {
      return NextResponse.json({ error: 'Invalid snapshot payload.' }, { status: 400 });
    }
    const elements = z.array(DriplElementSchema).max(MAX_SCENE_ELEMENTS).safeParse(decoded);
    if (!elements.success) {
      return NextResponse.json({ error: 'Invalid snapshot payload.' }, { status: 400 });
    }

    const serialized = JSON.stringify(elements.data);
    if (new TextEncoder().encode(serialized).byteLength > MAX_SNAPSHOT_BYTES) {
      return NextResponse.json({ error: 'Snapshot too large.' }, { status: 413 });
    }

    const result = await createSnapshot({
      data: serialized,
      ...(scopedCanvasId !== undefined ? { canvasId: scopedCanvasId } : {}),
    });
    if (result.status === 'capacity') {
      return NextResponse.json(
        { error: 'Snapshot capacity reached; try again later.' },
        { status: 503 }
      );
    }
    return NextResponse.json({ id: result.id }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: 'Snapshot too large.' }, { status: 413 });
    }
    return NextResponse.json({ error: 'Unable to create snapshot.' }, { status: 500 });
  }
}
