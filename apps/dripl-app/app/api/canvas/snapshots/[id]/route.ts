import { NextResponse } from 'next/server';
import { isSnapshotId, readSnapshotData } from '../_lib/snapshotStore';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!isSnapshotId(id)) {
    return NextResponse.json({ error: 'Snapshot not found.' }, { status: 404 });
  }

  let data: string | null;
  try {
    data = await readSnapshotData(id);
  } catch {
    return NextResponse.json({ error: 'Unable to load snapshot.' }, { status: 500 });
  }

  if (data === null) {
    return NextResponse.json({ error: 'Snapshot not found.' }, { status: 404 });
  }
  return NextResponse.json({ data }, { headers: { 'Cache-Control': 'no-store' } });
}
