import { NextResponse, type NextRequest } from 'next/server';
import { logError, logWarn } from '@dripl/common';
import { verifyToken } from '@dripl/utils/auth';
import { loadStoredTokenVersion } from '@dripl/db';
import {
  MAX_USER_ID_LENGTH,
  SESSION_COOKIE,
  candidateTokens,
  isSessionVerificationConfigured,
} from '@/lib/server/session';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export function isAuthConfigured(): boolean {
  return isSessionVerificationConfigured();
}

function sessionTokens(request: NextRequest): string[] {
  return candidateTokens({
    cookieValue: request.cookies?.get(SESSION_COOKIE)?.value,
    authorization: request.headers.get('authorization') ?? undefined,
  });
}

export type SnapshotCaller =
  { authorized: true; userId: string } | { authorized: false; response: NextResponse };

export async function getSnapshotCaller(request: NextRequest): Promise<SnapshotCaller> {
  if (!isAuthConfigured()) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: 'Authentication is not configured.' },
        { status: 503, headers: NO_STORE }
      ),
    };
  }

  for (const token of sessionTokens(request)) {
    const payload = await verifyToken(token, loadStoredTokenVersion);
    if (!payload || typeof payload.userId !== 'string') continue;
    const userId = payload.userId.trim();
    if (userId && userId.length <= MAX_USER_ID_LENGTH) {
      return { authorized: true, userId };
    }
  }

  return {
    authorized: false,
    response: NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: NO_STORE }
    ),
  };
}

export function denySnapshotAccess(canvasId: string, userId: string, event: string): NextResponse {
  logWarn(JSON.stringify({ level: 'warn', event, userId, canvasId }));
  return NextResponse.json(
    { error: 'Snapshot access denied.' },
    { status: 403, headers: NO_STORE }
  );
}

export function snapshotAccessCheckFailed(event: string, userId: string): NextResponse {
  logError(JSON.stringify({ level: 'error', event, userId }));
  return NextResponse.json(
    { error: 'Unable to verify snapshot access.' },
    { status: 500, headers: NO_STORE }
  );
}
