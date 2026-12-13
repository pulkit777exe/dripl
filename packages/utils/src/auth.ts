import jwt from 'jsonwebtoken';
import { requiredEnv } from './env';

const getJwtSecret = (): string => requiredEnv('JWT_SECRET');

export const INITIAL_TOKEN_VERSION = 0;

export const TOKEN_VERSION_CLAIM = 'ver';

export interface JwtPayload {
  userId: string;
  expiresAt: number;
  tokenVersion: number;
}

export type StoredTokenVersion = (userId: string) => Promise<number | null>;

export async function verifyToken(
  token: string,
  loadStoredTokenVersion: StoredTokenVersion
): Promise<JwtPayload | null> {
  const decoded = decodeToken(token);
  if (!decoded) return null;

  const stored = await loadStoredTokenVersion(decoded.userId);
  if (stored === null) return null;
  if (decoded.tokenVersion !== stored) return null;

  return decoded;
}

function decodeToken(token: string): JwtPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload & { userId?: unknown; [TOKEN_VERSION_CLAIM]?: unknown };
    if (
      typeof decoded.userId !== 'string' ||
      decoded.userId.length === 0 ||
      typeof decoded.exp !== 'number' ||
      !Number.isSafeInteger(decoded.exp * 1_000)
    ) {
      return null;
    }
    return {
      userId: decoded.userId,
      tokenVersion: readTokenVersion(decoded[TOKEN_VERSION_CLAIM]),
      expiresAt: decoded.exp * 1_000,
    };
  } catch {
    return null;
  }
}

function readTokenVersion(claim: unknown): number {
  if (claim === undefined) return INITIAL_TOKEN_VERSION;
  if (typeof claim !== 'number' || !Number.isSafeInteger(claim) || claim < 0) {
    return INITIAL_TOKEN_VERSION;
  }
  return claim;
}

export function signToken(userId: string, tokenVersion: number): string {
  if (!Number.isSafeInteger(tokenVersion) || tokenVersion < 0) {
    throw new RangeError(
      `signToken: tokenVersion must be a non-negative integer, got ${tokenVersion}`
    );
  }
  return jwt.sign({ userId, [TOKEN_VERSION_CLAIM]: tokenVersion }, getJwtSecret(), {
    expiresIn: '7d',
    algorithm: 'HS256',
  });
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authHeader);
  return match?.[1] ?? null;
}
