import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signToken } from '@dripl/utils/auth';

import {
  MAX_USER_ID_LENGTH,
  SESSION_COOKIE,
  candidateTokens,
  isSessionVerificationConfigured,
  readSessionBearer,
  readSessionUserId,
  userIdFromCandidates,
} from '@/lib/server/session';

const cookieJar = vi.hoisted(() => new Map<string, string>());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));

const storedGenerations = vi.hoisted(() => new Map<string, number | null>());

vi.mock('@dripl/db', () => ({
  loadStoredTokenVersion: async (userId: string) => storedGenerations.get(userId) ?? null,
}));

const token = (label: string) => `header.${label}.signature`;

const MALFORMED_COOKIE = 'abc%ZZdef';

describe('candidateTokens', () => {
  beforeEach(() => {
    cookieJar.clear();
  });

  afterEach(() => {
    cookieJar.clear();
  });

  it('prefers the cookie over the authorization header', () => {
    const result = candidateTokens({
      cookieValue: token('cookie'),
      authorization: `Bearer ${token('header')}`,
    });

    expect(result).toEqual([token('cookie'), token('header')]);
  });

  it('decodes a percent-encoded cookie value the way encodeURIComponent wrote it', () => {
    const encoded = encodeURIComponent(token('a'));

    expect(candidateTokens({ cookieValue: encoded })).toEqual([token('a')]);
  });

  it('falls back to the raw cookie value when decoding throws', () => {
    expect(candidateTokens({ cookieValue: MALFORMED_COOKIE })).toEqual([MALFORMED_COOKIE]);
  });

  it.each([
    ['an empty cookie value', ''],
    ['a cookie value of only a percent sign', '%'],
  ])('tolerates %s', (_label, cookieValue) => {
    expect(() => candidateTokens({ cookieValue })).not.toThrow();
  });

  it('does not offer an empty credential when decoding yields nothing', () => {
    expect(candidateTokens({ cookieValue: '' })).toEqual([]);
  });

  it.each([
    ['no inputs at all', {}],
    ['an undefined cookie value', { cookieValue: undefined }],
    ['a null authorization header', { authorization: null }],
    ['an undefined authorization header', { authorization: undefined }],
    ['an empty authorization header', { authorization: '' }],
  ])('yields no candidates for %s', (_label, input) => {
    expect(candidateTokens(input)).toEqual([]);
  });

  it.each([
    ['a lowercase scheme', 'bearer tok-h', ['tok-h']],
    ['an uppercase scheme', 'BEARER tok-h', ['tok-h']],
    ['extra spaces after the scheme', 'Bearer    tok-h', ['tok-h']],
    ['a trailing space', 'Bearer tok-h ', ['tok-h']],
    ['a Basic credential', 'Basic dXNlcjpwYXNz', []],
    ['a bare token with no scheme', 'tok-h', []],
    ['a scheme with no token', 'Bearer', []],
    ['a two-token header', 'Bearer tok-a tok-b', []],
  ])('handles %s', (_label, authorization, expected) => {
    expect(candidateTokens({ authorization })).toEqual(expected);
  });

  it('de-duplicates a token supplied on both transports', () => {
    const shared = token('shared');

    expect(candidateTokens({ cookieValue: shared, authorization: `Bearer ${shared}` })).toEqual([
      shared,
    ]);
  });

  it('de-duplicates a token whose encoded cookie equals the raw header token', () => {
    const plain = token('a');

    expect(
      candidateTokens({ cookieValue: encodeURIComponent(plain), authorization: `Bearer ${plain}` })
    ).toEqual([plain]);
  });

  it('keeps genuinely different tokens from the two transports', () => {
    const result = candidateTokens({
      cookieValue: token('cookie'),
      authorization: `Bearer ${token('header')}`,
    });

    expect(new Set(result).size).toBe(result.length);
    expect(result).toHaveLength(2);
  });

  it('orders a real signed cookie token ahead of a real signed header token', () => {
    process.env.JWT_SECRET = 'test-secret-for-candidate-ordering';
    try {
      const cookieToken = signToken('user-cookie', 0);
      const headerToken = signToken('user-header', 0);

      const result = candidateTokens({
        cookieValue: encodeURIComponent(cookieToken),
        authorization: `Bearer ${headerToken}`,
      });

      expect(result).toEqual([cookieToken, headerToken]);
    } finally {
      delete process.env.JWT_SECRET;
    }
  });
});

describe('readSessionUserId / readSessionBearer', () => {
  beforeEach(() => {
    cookieJar.clear();
    storedGenerations.clear();
    process.env.JWT_SECRET = 'test-secret-for-session-readers';
  });

  afterEach(() => {
    cookieJar.clear();
    storedGenerations.clear();
    delete process.env.JWT_SECRET;
  });

  function signed(userId: string, tokenVersion = 0): string {
    storedGenerations.set(userId, tokenVersion);
    return signToken(userId, tokenVersion);
  }

  it('reports the configured state from JWT_SECRET', () => {
    expect(isSessionVerificationConfigured()).toBe(true);
    delete process.env.JWT_SECRET;
    expect(isSessionVerificationConfigured()).toBe(false);
  });

  it('reads the signed-in user id from the cookie', async () => {
    cookieJar.set(SESSION_COOKIE, signed('user-1'));

    expect(await readSessionUserId()).toBe('user-1');
  });

  it('reads through the encoded form the cookie is actually written in', async () => {
    cookieJar.set(SESSION_COOKIE, encodeURIComponent(signed('user-1')));

    expect(await readSessionUserId()).toBe('user-1');
  });

  it('hands back the raw token alongside a verified user id', async () => {
    const token = signed('user-1');
    cookieJar.set(SESSION_COOKIE, token);

    expect(await readSessionUserId()).toBe('user-1');
    expect(await readSessionBearer()).toBe(token);
  });

  it('returns the decoded token rather than the encoded cookie value', async () => {
    const token = signed('user-1');
    cookieJar.set(SESSION_COOKIE, encodeURIComponent(token));

    expect(await readSessionBearer()).toBe(token);
  });

  it.each([
    ['no cookie at all', () => undefined],
    ['a token that is not a JWT', () => 'not-a-jwt'],
    ['a token signed with another secret', () => signTokenWithWrongSecret()],
    ['a revoked token', () => revoked()],
    ['a token for a deleted account', () => signToken('ghost', 0)],
  ])('reports no session for %s', async (_label, makeCookie) => {
    const token = makeCookie();
    if (token !== undefined) cookieJar.set(SESSION_COOKIE, token);

    expect(await readSessionUserId()).toBeNull();
    expect(await readSessionBearer()).toBeNull();
  });

  function signTokenWithWrongSecret(): string {
    const previous = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'a-different-secret';
    try {
      const forged = signToken('user-1', 0);
      storedGenerations.set('user-1', 0);
      return forged;
    } finally {
      process.env.JWT_SECRET = previous;
    }
  }

  function revoked(): string {
    storedGenerations.set('user-1', 1);
    return signToken('user-1', 0);
  }

  it('reports no session rather than throwing when JWT_SECRET is absent', async () => {
    cookieJar.set(SESSION_COOKIE, signToken('user-1', 0));
    delete process.env.JWT_SECRET;

    expect(isSessionVerificationConfigured()).toBe(false);
    expect(await readSessionUserId()).toBeNull();
    expect(await readSessionBearer()).toBeNull();
  });

  it('refuses a user id longer than the documented maximum', async () => {
    const tooLong = 'x'.repeat(MAX_USER_ID_LENGTH + 1);
    cookieJar.set(SESSION_COOKIE, signed(tooLong));

    expect(await readSessionUserId()).toBeNull();
    expect(await readSessionBearer()).toBeNull();
  });

  it('accepts a user id exactly at the maximum length', async () => {
    const atLimit = 'x'.repeat(MAX_USER_ID_LENGTH);
    cookieJar.set(SESSION_COOKIE, signed(atLimit));

    expect(await readSessionUserId()).toBe(atLimit);
  });

  it('trims whitespace from the user id claim', async () => {
    cookieJar.set(SESSION_COOKIE, signed('  user-1  '));

    expect(await readSessionUserId()).toBe('user-1');
  });

  it('propagates a storage failure rather than reporting no session', async () => {
    const db = await import('@dripl/db');
    vi.spyOn(db, 'loadStoredTokenVersion').mockRejectedValueOnce(
      new Error('database is unreachable')
    );
    cookieJar.set(SESSION_COOKIE, signed('user-1'));

    await expect(readSessionUserId()).rejects.toThrow('database is unreachable');
  });
});

describe('userIdFromCandidates', () => {
  beforeEach(() => {
    storedGenerations.clear();
    process.env.JWT_SECRET = 'test-secret-for-session-readers';
  });

  afterEach(() => {
    storedGenerations.clear();
    delete process.env.JWT_SECRET;
  });

  it('returns null for an empty candidate list', async () => {
    expect(await userIdFromCandidates([])).toBeNull();
  });

  it('tries the next candidate when the first does not verify', async () => {
    storedGenerations.set('user-2', 0);

    expect(await userIdFromCandidates(['not-a-jwt', signToken('user-2', 0)])).toBe('user-2');
  });

  it('returns the first candidate that verifies', async () => {
    storedGenerations.set('user-1', 0);
    storedGenerations.set('user-2', 0);

    expect(await userIdFromCandidates([signToken('user-1', 0), signToken('user-2', 0)])).toBe(
      'user-1'
    );
  });

  it('reports no session when JWT_SECRET is absent, without consulting storage', async () => {
    delete process.env.JWT_SECRET;

    expect(await userIdFromCandidates(['anything'])).toBeNull();
  });
});
