import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

import bcrypt from 'bcryptjs';
import { db } from '@dripl/db';
import { hashToken } from '../../lib/tokenHash';
import { AuthService } from '../../services/authService';

const HASH = 'stored-password-hash';
const PASSWORD = 'correct-horse-battery';
const WRONG = 'not-the-password';

const LOCKOUT_MS = 15 * 60 * 1000;

let caseCounter = 0;
const freshAddress = (): string => `user-${(caseCounter += 1)}@example.com`;

function accountRow(
  overrides: Record<string, unknown> = {}
): Awaited<ReturnType<typeof db.user.findUnique>> {
  return {
    id: 'some-account',
    email: 'some-account@example.com',
    name: null,
    image: null,
    emailVerified: true,
    password: HASH,
    tokenVersion: 0,
    ...overrides,
  } as unknown as Awaited<ReturnType<typeof db.user.findUnique>>;
}

function everyAddressIsAnAccount(): void {
  vi.spyOn(db.user, 'findUnique').mockImplementation((async () =>
    accountRow()) as unknown as typeof db.user.findUnique);
}

let compare: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  compare = vi.spyOn(bcrypt, 'compare');
  compare.mockResolvedValue(false);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the attempt counter at its exact boundary', () => {
  it('arms the lock on the fifth failure and refuses from the sixth', async () => {
    const address = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    const answers = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      answers.push((await AuthService.login(address, WRONG)).type);
    }

    expect(answers).toEqual([
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'account_locked',
    ]);
  });

  it('refuses the correct password while the account is locked', async () => {
    const address = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(address, WRONG);
    }

    expect(await AuthService.login(address, PASSWORD)).toEqual({ type: 'account_locked' });
    expect(compare).toHaveBeenCalledTimes(5);
  });

  it('does not extend the lock when a locked account keeps failing', async () => {
    const address = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(address, WRONG);
    }
    expect(await AuthService.login(address, WRONG)).toEqual({ type: 'account_locked' });

    for (let round = 0; round < 20; round += 1) {
      vi.advanceTimersByTime(30_000);
      expect(await AuthService.login(address, WRONG), `round ${round}`).toEqual({
        type: 'account_locked',
      });
    }

    vi.advanceTimersByTime(5 * 60 * 1000);
    compare.mockResolvedValue(true);
    expect(await AuthService.login(address, PASSWORD)).toMatchObject({ type: 'success' });
  });

  it('clears the counter on a successful login', async () => {
    const address = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await AuthService.login(address, WRONG);
    }
    compare.mockResolvedValue(true);
    expect(await AuthService.login(address, PASSWORD)).toMatchObject({ type: 'success' });

    compare.mockResolvedValue(false);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await AuthService.login(address, WRONG);
    }
    expect(await AuthService.login(address, WRONG)).toEqual({ type: 'invalid_password' });
  });

  it('scopes the lockout to one email address', async () => {
    const locked = freshAddress();
    const bystander = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(locked, WRONG);
    }
    expect(await AuthService.login(locked, WRONG)).toEqual({ type: 'account_locked' });

    compare.mockResolvedValue(true);
    expect(await AuthService.login(bystander, PASSWORD)).toMatchObject({ type: 'success' });
  });

  it('expires on its own after the lockout window', async () => {
    const address = freshAddress();
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(address, WRONG);
    }

    vi.advanceTimersByTime(LOCKOUT_MS - 1);
    expect(await AuthService.login(address, WRONG)).toEqual({ type: 'account_locked' });

    vi.advanceTimersByTime(2);
    compare.mockResolvedValue(true);
    expect(await AuthService.login(address, PASSWORD)).toMatchObject({ type: 'success' });
  });
});

describe('an address that cannot log in is never counted as an attempt', () => {
  it('does not count an address with no account', async () => {
    const unknown = freshAddress();
    vi.spyOn(db.user, 'findUnique').mockResolvedValue(null);

    for (let attempt = 0; attempt < 8; attempt += 1) {
      expect(await AuthService.login(unknown, WRONG)).toEqual({ type: 'not_found' });
    }
    expect(compare).toHaveBeenCalledTimes(8);

    everyAddressIsAnAccount();
    const answers = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      answers.push((await AuthService.login(unknown, WRONG)).type);
    }
    expect(answers).toEqual([
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'invalid_password',
      'account_locked',
    ]);
  });

  it('does not count an unverified account', async () => {
    const address = freshAddress();
    vi.spyOn(db.user, 'findUnique').mockResolvedValue(
      accountRow({ id: 'user-unverified', email: address, emailVerified: false })
    );

    for (let attempt = 0; attempt < 8; attempt += 1) {
      expect(await AuthService.login(address, PASSWORD)).toEqual({ type: 'needs_verification' });
    }

    expect(compare).toHaveBeenCalledTimes(8);

    vi.mocked(db.user.findUnique).mockResolvedValue(
      accountRow({ id: 'user-unverified', email: address, emailVerified: true })
    );
    compare.mockResolvedValue(true);
    expect(await AuthService.login(address, PASSWORD)).toMatchObject({ type: 'success' });
  });
});

describe('a successful password reset clears the lockout', () => {
  it('lets the owner sign in immediately after resetting', async () => {
    const address = freshAddress();
    const ownerId = `owner-${address}`;
    const resetId = `reset-${address}`;
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(address, WRONG);
    }
    expect(await AuthService.login(address, PASSWORD)).toEqual({ type: 'account_locked' });

    const expiresAt = new Date(Date.now() + 60_000);
    await db.user.create({
      data: { id: ownerId, email: address, emailVerified: true },
    });
    await db.passwordResetToken.create({
      data: { id: resetId, token: hashToken('reset-token'), email: address, expiresAt },
    });
    vi.spyOn(db.passwordResetToken, 'findUnique').mockResolvedValue({
      id: resetId,
      email: address,
      expiresAt,
    } as never);
    vi.spyOn(db.user, 'findUnique').mockResolvedValue(accountRow({ id: ownerId, email: address }));
    vi.spyOn(bcrypt, 'hash').mockResolvedValue('new-hash' as never);

    expect(await AuthService.resetPassword('reset-token', 'new-password')).toBe(true);

    compare.mockResolvedValue(true);
    expect(await AuthService.login(address, PASSWORD)).toMatchObject({ type: 'success' });
  });
});

describe('login attempt storage bounds the counter map', () => {
  it('evicts the oldest addresses instead of growing without bound', async () => {
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    const oldest = freshAddress();
    await AuthService.login(oldest, WRONG);
    for (let index = 0; index < 10_050; index += 1) {
      await AuthService.login(`bulk-${index}@example.com`, WRONG);
    }

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(
        (await AuthService.login(oldest, WRONG)).type,
        `failure ${attempt} after the sweep`
      ).toBe('invalid_password');
    }
    expect((await AuthService.login(oldest, WRONG)).type).toBe('account_locked');
  });

  it('keeps recently exhausted addresses exhausted rather than clearing the map', async () => {
    everyAddressIsAnAccount();
    compare.mockResolvedValue(false);

    for (let index = 0; index < 10_050; index += 1) {
      await AuthService.login(`bulk-${index}@example.com`, WRONG);
    }
    const newest = freshAddress();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await AuthService.login(newest, WRONG);
    }

    for (let index = 0; index < 20; index += 1) {
      await AuthService.login(`later-${index}@example.com`, WRONG);
    }

    expect((await AuthService.login(newest, WRONG)).type).toBe('account_locked');
  });
});
