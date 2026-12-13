import { cookies } from 'next/headers';
import { extractBearerToken, verifyToken } from '@dripl/utils/auth';
import { loadStoredTokenVersion } from '@dripl/db';

export const SESSION_COOKIE = 'dripl-session';

export const MAX_USER_ID_LENGTH = 200;

export function isSessionVerificationConfigured(): boolean {
  return Boolean(process.env.JWT_SECRET);
}

function decodeCookieToken(cookieToken: string): string {
  try {
    return decodeURIComponent(cookieToken);
  } catch {
    return cookieToken;
  }
}

export function candidateTokens(input: {
  cookieValue?: string | undefined;
  authorization?: string | null | undefined;
}): string[] {
  const tokens: string[] = [];
  const cookieToken = input.cookieValue;
  if (cookieToken) {
    const decoded = decodeCookieToken(cookieToken);
    if (decoded) tokens.push(decoded);
  }

  const bearerToken = extractBearerToken(input.authorization ?? undefined);
  if (bearerToken && !tokens.includes(bearerToken)) tokens.push(bearerToken);
  return tokens;
}

export async function userIdFromCandidates(tokens: readonly string[]): Promise<string | null> {
  if (!isSessionVerificationConfigured()) return null;
  for (const token of tokens) {
    const payload = await verifyToken(token, loadStoredTokenVersion);
    if (!payload || typeof payload.userId !== 'string') continue;
    const userId = payload.userId.trim();
    if (userId && userId.length <= MAX_USER_ID_LENGTH) return userId;
  }
  return null;
}

export async function readSessionUserId(): Promise<string | null> {
  const jar = await cookies();
  return userIdFromCandidates(candidateTokens({ cookieValue: jar.get(SESSION_COOKIE)?.value }));
}

export type SessionBearer = string | null;

export async function readSessionBearer(): Promise<SessionBearer> {
  if (!isSessionVerificationConfigured()) return null;
  const jar = await cookies();
  for (const token of candidateTokens({ cookieValue: jar.get(SESSION_COOKIE)?.value })) {
    if ((await userIdFromCandidates([token])) !== null) return token;
  }
  return null;
}
