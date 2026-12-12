import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { loadStoredTokenVersion } from '@dripl/db';
import { isUserSessionCurrent, validateTicket } from '../auth';
import { fixtureUserTicket } from './fixtureUserTicket';

vi.mock('@dripl/db', () => ({ loadStoredTokenVersion: vi.fn() }));

describe('validateTicket', () => {
  beforeEach(() => {
    vi.stubEnv('HTTP_SERVER_URL', 'http://http-server:3002');
    vi.stubEnv('INTERNAL_SECRET', 'internal-test-secret');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('accepts a user principal from the internal validator', async () => {
    const principal = fixtureUserTicket('user-1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => principal,
      })
    );

    await expect(validateTicket('ticket-user')).resolves.toEqual(principal);
  });

  it('requires valid session metadata on a user principal', async () => {
    const principal = fixtureUserTicket('user-1');
    for (const payload of [
      { kind: 'user', userId: 'user-1' },
      { ...principal, tokenVersion: -1 },
      { ...principal, tokenVersion: '0' },
      { ...principal, sessionExpiresAt: Date.now() - 1 },
    ]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => payload }));
      await expect(validateTicket('ticket-user')).resolves.toBeNull();
    }
  });

  it('accepts a scoped public-share principal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          kind: 'share',
          fileId: 'file-1',
          token: 'share-token',
          permission: 'edit',
        }),
      })
    );

    await expect(validateTicket('ticket-share')).resolves.toEqual({
      kind: 'share',
      fileId: 'file-1',
      token: 'share-token',
      permission: 'edit',
    });
  });

  it('rejects malformed or rejected principals', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ kind: 'share', fileId: 'file-1', permission: 'admin' }),
      })
    );
    await expect(validateTicket('bad-share')).resolves.toBeNull();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    await expect(validateTicket('expired')).resolves.toBeNull();
  });
});

describe('live WebSocket sessions', () => {
  const read = vi.mocked(loadStoredTokenVersion);

  beforeEach(() => read.mockReset());

  it('coalesces simultaneous version reads without reusing a completed verdict', async () => {
    const principal = fixtureUserTicket('user-1');
    read.mockResolvedValueOnce(1);
    const valid = isUserSessionCurrent({ ...principal, tokenVersion: 1 });
    const stale = isUserSessionCurrent(principal);
    await expect(Promise.all([valid, stale])).resolves.toEqual([true, false]);
    expect(read).toHaveBeenCalledOnce();

    read.mockResolvedValueOnce(2);
    await expect(isUserSessionCurrent({ ...principal, tokenVersion: 1 })).resolves.toBe(false);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('rejects a known-expired session without a database read', async () => {
    const expired = { ...fixtureUserTicket('user-1'), sessionExpiresAt: Date.now() - 1 };
    await expect(isUserSessionCurrent(expired)).resolves.toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
});
