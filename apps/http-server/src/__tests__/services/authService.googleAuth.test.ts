import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

import { db } from '@dripl/db';
import { AuthService } from '../../services/authService';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';
import { seedSessionUser } from '../test-utils/authenticatedRequest';

const EXISTING_ID = 'user-existing';
const GOOGLE_EMAIL = 'person@example.com';

beforeEach(() => {
  resetFakeDb();
});

function seedExisting(overrides: Record<string, unknown> = {}): void {
  seedSessionUser(EXISTING_ID, {
    email: GOOGLE_EMAIL,
    name: null,
    image: null,
    emailVerified: true,
    ...overrides,
  });
}

describe('a Google account seen for the first time', () => {
  it('creates the account with the profile Google sent', async () => {
    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', 'https://img/ada.png');

    const stored = fakeDb()
      .rows('user')
      .find(row => row.email === GOOGLE_EMAIL);
    expect(stored).toMatchObject({
      email: GOOGLE_EMAIL,
      name: 'Ada',
      image: 'https://img/ada.png',
      emailVerified: expect.anything(),
    });
    expect(user).toMatchObject({ email: GOOGLE_EMAIL, name: 'Ada', image: 'https://img/ada.png' });
  });

  it('reports a generation the session token can be signed at', async () => {
    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(user.tokenVersion).toBe(fakeDb().tokenVersionOf(user.id));
  });

  it('creates the account unverified, which is the defect', async () => {
    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(
      fakeDb()
        .rows('user')
        .find(row => row.id === user.id)?.emailVerified
    ).toBe(false);
  });

  it('leaves the account unable to sign in with a password afterwards', async () => {
    await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    const row = fakeDb()
      .rows('user')
      .find(candidate => candidate.email === GOOGLE_EMAIL);
    if (row) fakeDb().seed('user', { ...row, password: 'a-hash' });

    expect(await AuthService.login(GOOGLE_EMAIL, 'a-hash')).toEqual({
      type: 'needs_verification',
    });
  });

  it('stores absent profile fields as null', async () => {
    const user = await AuthService.googleAuth(GOOGLE_EMAIL, null, null);

    const stored = fakeDb()
      .rows('user')
      .find(row => row.id === user.id);
    expect(stored?.name).toBeNull();
    expect(stored?.image).toBeNull();
  });
});

describe('an existing account signing in again', () => {
  it('adopts the Google name when the account has none', async () => {
    seedExisting({ name: null });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(user.name).toBe('Ada');
    expect(fakeDb().rows('user')[0]?.name).toBe('Ada');
  });

  it('adopts a changed Google image', async () => {
    seedExisting({ name: 'Ada', image: 'https://img/old.png' });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', 'https://img/new.png');

    expect(user.image).toBe('https://img/new.png');
    expect(fakeDb().rows('user')[0]?.image).toBe('https://img/new.png');
  });

  it('does not overwrite a name the account already has', async () => {
    seedExisting({ name: 'Chosen In App' });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(user.name).toBe('Chosen In App');
    expect(fakeDb().rows('user')[0]?.name).toBe('Chosen In App');
  });

  it('issues no update when Google sends nothing new', async () => {
    seedExisting({ name: 'Chosen In App', image: 'https://img/same.png' });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', 'https://img/same.png');

    expect(user).toMatchObject({ name: 'Chosen In App', image: 'https://img/same.png' });
    expect(fakeDb().rows('user')).toHaveLength(1);
    expect(fakeDb().rows('user')[0]?.updatedAt).toEqual(new Date('2026-01-01T00:00:00.000Z'));
  });

  it('does not clear the stored name when Google omits one', async () => {
    seedExisting({ name: 'Chosen In App', image: 'https://img/same.png' });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, null, 'https://img/same.png');

    expect(user.name).toBe('Chosen In App');
  });

  it('does not clear the stored image when Google omits one', async () => {
    seedExisting({ name: 'Ada', image: 'https://img/custom.png' });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(user.image).toBe('https://img/custom.png');
  });

  it('reports the stored generation, not the initial one', async () => {
    seedSessionUser(EXISTING_ID, {
      email: GOOGLE_EMAIL,
      emailVerified: true,
      tokenVersion: 3,
    });

    const user = await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(user.tokenVersion).toBe(3);
  });

  it('does not create a second account for the same address', async () => {
    seedExisting({ name: 'Ada' });

    await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(fakeDb().rows('user')).toHaveLength(1);
  });

  it('creates a separate account for a different address', async () => {
    seedExisting({ name: 'Ada' });

    await AuthService.googleAuth('someone-else@example.com', 'Grace', null);

    expect(
      fakeDb()
        .rows('user')
        .map(row => row.email)
        .sort()
    ).toEqual([GOOGLE_EMAIL, 'someone-else@example.com']);
  });

  it('looks the account up by the email from the verified payload', async () => {
    seedExisting({ name: 'Ada' });
    const findUnique = vi.spyOn(db.user, 'findUnique');

    await AuthService.googleAuth(GOOGLE_EMAIL, 'Ada', null);

    expect(findUnique).toHaveBeenCalledWith({ where: { email: GOOGLE_EMAIL } });
  });
});
