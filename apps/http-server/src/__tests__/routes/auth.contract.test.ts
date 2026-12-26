import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

import request from 'supertest';
import jwt from 'jsonwebtoken';
import { signToken } from '@dripl/utils/auth';
import { db } from '@dripl/db';
import { authRouter } from '../../routes/auth';
import { wsTicketStore, wsTicketRouter } from '../../routes/wsTickets';
import {
  bearer,
  buildApp,
  CSRF_TOKEN,
  get,
  malformedCredentials,
  OWNER_ID,
  post,
  put,
  raw,
} from '../test-utils/authenticatedRequest';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';
import { hashToken } from '../../lib/tokenHash';
import { sessionTokenFromResponse } from '../test-utils/sessionCookie';

const app = buildApp([
  { path: '/api/auth', router: authRouter, auth: false },
  { path: '/api/auth', router: wsTicketRouter, auth: false },
]);
const unguardedApp = buildApp([{ path: '/api/auth', router: authRouter }], {
  csrf: false,
  auth: false,
});

const SECRET = process.env.JWT_SECRET as string;
const PASSWORD = 'correct-horse';

const PASSWORD_HASH = '$2b$04$jRnHNEwukQCuXZTtSW20GeSjtn6tdWrElVvPBYi8MqWY2RHiKsuT.';

let emailCounter = 0;
function nextEmail(): string {
  emailCounter += 1;
  return `login-case-${emailCounter}@example.com`;
}

function seedUser(overrides: Record<string, unknown> = {}): void {
  fakeDb().seed('user', {
    id: OWNER_ID,
    email: 'owner@example.com',
    name: 'Owner',
    image: null,
    emailVerified: true,
    password: PASSWORD_HASH,
    tokenVersion: 0,
    ...overrides,
  });
}

describe('POST /api/auth/register', () => {
  beforeEach(() => {
    resetFakeDb();
  });

  it('creates an unverified account and answers 201', async () => {
    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'new@example.com',
      password: 'longenough1',
      name: 'New',
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      message: 'Registration successful. Please verify your email to login.',
      pendingVerification: true,
    });
    const created = fakeDb()
      .rows('user')
      .find(user => user.email === 'new@example.com');
    expect(created?.emailVerified).toBe(false);
    expect(fakeDb().rows('emailVerificationToken')).toHaveLength(1);
  });

  it('answers the same 201 pending-verification for an already-registered address', async () => {
    seedUser();

    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'owner@example.com',
      password: 'longenough1',
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      message: 'Registration successful. Please verify your email to login.',
      pendingVerification: true,
    });
    expect(fakeDb().rows('user')).toHaveLength(1);
    expect(fakeDb().rows('emailVerificationToken')).toHaveLength(0);
  });

  it('answers the same 201 pending-verification for an unverified address with a live token', async () => {
    seedUser({ emailVerified: false });
    fakeDb().seed('emailVerificationToken', {
      id: 'tok-old',
      token: hashToken('old'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'owner@example.com',
      password: 'longenough1',
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      message: 'Registration successful. Please verify your email to login.',
      pendingVerification: true,
    });
    expect(fakeDb().rows('emailVerificationToken')).toHaveLength(1);
    expect(fakeDb().rows('emailVerificationToken')[0]?.token).toBe(hashToken('old'));
  });

  it('rotates an expired verification token', async () => {
    seedUser({ emailVerified: false });
    fakeDb().seed('emailVerificationToken', {
      id: 'tok-stale',
      token: hashToken('stale'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() - 1_000),
    });

    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'owner@example.com',
      password: 'longenough1',
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      message: 'Registration successful. Please verify your email to login.',
      pendingVerification: true,
    });
    expect(fakeDb().rows('emailVerificationToken')).toHaveLength(1);
    expect(fakeDb().rows('emailVerificationToken')[0]?.token).not.toBe('stale');
  });

  it('answers 400 INVALID_PAYLOAD with zod details for a short password', async () => {
    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'new@example.com',
      password: 'short',
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_PAYLOAD');
    expect(response.body.details.fieldErrors.password).toBeDefined();
    expect(fakeDb().rows('user')).toHaveLength(0);
  });

  it('answers 500 when the service throws', async () => {
    const create = vi.spyOn(db.user, 'create').mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/register', 'anonymous', {
      email: 'new@example.com',
      password: 'longenough1',
    });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to register user');
    create.mockRestore();
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(() => {
    resetFakeDb();
  });

  it('answers 401 INVALID_CREDENTIALS for an unknown address', async () => {
    const response = await post(app, '/api/auth/login', 'anonymous', {
      email: nextEmail(),
      password: PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
      statusCode: 401,
    });
  });

  it('answers the same 401 INVALID_CREDENTIALS for an unverified account as for an unknown one', async () => {
    const email = nextEmail();
    seedUser({ email, emailVerified: false });

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
      statusCode: 401,
    });
    expect(response.body).not.toHaveProperty('needsVerification');
  });

  it('answers 401 INVALID_CREDENTIALS for a wrong password', async () => {
    const email = nextEmail();
    seedUser({ email });

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: 'wrong-horse',
    });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('INVALID_CREDENTIALS');
  });

  it('answers 401 INVALID_CREDENTIALS for an account with no password set', async () => {
    const email = nextEmail();
    seedUser({ email, password: null });

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(401);
    expect(response.body.error).toBe('INVALID_CREDENTIALS');
  });

  it('answers 429 ACCOUNT_LOCKED after repeated failures, even with the right password', async () => {
    const email = nextEmail();
    seedUser({ email });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await post(app, '/api/auth/login', 'anonymous', { email, password: 'wrong-horse' });
    }

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(429);
    expect(response.body).toEqual({
      error: 'ACCOUNT_LOCKED',
      message: 'Too many failed attempts. Try again later.',
      statusCode: 429,
    });
  });

  it('issues a session token and cookie on success', async () => {
    const email = nextEmail();
    seedUser({ email });

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({
      id: OWNER_ID,
      email,
      name: 'Owner',
      image: null,
    });
    const sessionCookie = (response.headers['set-cookie'] as unknown as string[]).find(cookie =>
      cookie.startsWith('dripl-session=')
    );
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');

    const token = sessionTokenFromResponse(response);
    expect(jwt.verify(token, SECRET, { algorithms: ['HS256'] })).toMatchObject({
      userId: OWNER_ID,
    });
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);
  });

  it('answers 400 INVALID_PAYLOAD for a malformed body', async () => {
    const response = await post(app, '/api/auth/login', 'anonymous', { email: 'nope' });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_PAYLOAD');
    expect(response.body.details.fieldErrors.email).toBeDefined();
  });

  it('answers 500 when the service throws', async () => {
    const email = nextEmail();
    seedUser({ email });
    const findUnique = vi.spyOn(db.user, 'findUnique').mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/login', 'anonymous', {
      email,
      password: PASSWORD,
    });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to login');
    findUnique.mockRestore();
  });
});

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
  });

  it('clears the session cookie', async () => {
    const response = await post(app, '/api/auth/logout', OWNER_ID);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    const cookie = (response.headers['set-cookie'] as unknown as string[]).find(entry =>
      entry.startsWith('dripl-session=')
    );
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/dripl-session=;/);
  });

  it('revokes the token that was presented, so it no longer authenticates', async () => {
    const before = await get(app, '/api/auth/me', OWNER_ID);
    expect(before.status).toBe(200);
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);

    const logout = await post(app, '/api/auth/logout', OWNER_ID);
    expect(logout.status).toBe(200);
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);

    const after = await get(app, '/api/auth/me', OWNER_ID);
    expect(after.status).toBe(401);
    expect(after.body.error).toBe('UNAUTHORIZED');
  });

  it('invalidates a token from another device, since revocation is per account', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const phone = bearer(OWNER_ID);
    const laptop = bearer(OWNER_ID);
    vi.useRealTimers();
    expect(phone).toBe(laptop);

    expect((await get(app, '/api/auth/me', OWNER_ID)).status).toBe(200);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${phone}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
      .set('x-csrf-token', CSRF_TOKEN);
    expect(logout.status).toBe(200);

    const stillHeld = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${laptop}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
    expect(stillHeld.status).toBe(401);
  });

  it('lets the user sign in again and mint a token that works', async () => {
    await post(app, '/api/auth/logout', OWNER_ID);
    expect((await get(app, '/api/auth/me', OWNER_ID)).status).toBe(401);

    const login = await post(app, '/api/auth/login', 'anonymous', {
      email: 'owner@example.com',
      password: PASSWORD,
    });
    expect(login.status).toBe(200);

    const minted = sessionTokenFromResponse(login);
    const claims = jwt.verify(minted, SECRET, { algorithms: ['HS256'] }) as {
      userId: string;
      ver?: number;
    };
    expect(claims.userId).toBe(OWNER_ID);
    expect(claims.ver).toBe(fakeDb().tokenVersionOf(OWNER_ID));
    expect(claims.ver).toBe(1);

    const after = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${minted}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
    expect(after.status).toBe(200);
    expect(after.body.user.id).toBe(OWNER_ID);
  });

  for (const [label, credentials] of [
    ['no credential at all', {}],
    ['a forged token', { header: 'Bearer a.b.c' }],
    ['a token whose account does not exist', { header: `Bearer ${signToken('user-ghost', 0)}` }],
  ] as const) {
    it(`still clears the cookie and answers 200 with ${label}`, async () => {
      const response = await raw('post', app, '/api/auth/logout', credentials);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ ok: true });
      const cookie = (response.headers['set-cookie'] as unknown as string[]).find(entry =>
        entry.startsWith('dripl-session=')
      );
      expect(cookie).toMatch(/dripl-session=;/);
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);
    });
  }

  it('answers 200 without revoking anything when the write fails', async () => {
    const update = vi.spyOn(db.user, 'update').mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/logout', OWNER_ID);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    update.mockRestore();
  });
});

describe('GET /api/auth/me', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
  });

  it('returns the profile for the token subject', async () => {
    const response = await get(app, '/api/auth/me', OWNER_ID);

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({
      id: OWNER_ID,
      email: 'owner@example.com',
      name: 'Owner',
      image: null,
    });
  });

  it('answers 401 when the token subject no longer exists', async () => {
    const response = await get(app, '/api/auth/me', 'user-deleted');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'UNAUTHORIZED',
      message: 'Invalid or expired token',
      statusCode: 401,
    });
  });

  it('still answers 404 from the route when the account vanishes mid-request', async () => {
    const findUnique = vi
      .spyOn(db.user, 'findUnique')
      .mockResolvedValueOnce({ tokenVersion: 0 } as never)
      .mockResolvedValueOnce(null);

    const response = await get(app, '/api/auth/me', OWNER_ID);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'User not found',
      statusCode: 404,
    });
    findUnique.mockRestore();
  });

  for (const credentials of malformedCredentials()) {
    it(`rejects ${credentials.label}`, async () => {
      const response = await raw('get', app, '/api/auth/me', credentials);

      expect(response.status).toBe(401);
      expect(response.body.error).toBe('UNAUTHORIZED');
    });
  }

  it('the route carries its own guard behind the middleware', async () => {
    const response = await get(unguardedApp, '/api/auth/me');

    expect(response.status).toBe(401);
    expect(response.body.message).toBe('Authentication required');
  });

  it('answers 500 when the service throws', async () => {
    const findUnique = vi
      .spyOn(db.user, 'findUnique')
      .mockResolvedValueOnce({ tokenVersion: 0 } as never)
      .mockRejectedValueOnce(new Error('db down'));

    const response = await get(app, '/api/auth/me', OWNER_ID);

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to load user profile');
    findUnique.mockRestore();
  });
});

describe('PUT /api/auth/profile', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
  });

  it('updates only the fields the caller sent', async () => {
    const response = await put(app, '/api/auth/profile', OWNER_ID, { name: 'Renamed' });

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ id: OWNER_ID, name: 'Renamed' });
    expect(fakeDb().rows('user')[0]?.email).toBe('owner@example.com');
  });

  it('cannot retarget the update at another user', async () => {
    fakeDb().seed('user', { id: 'user-victim', email: 'victim@example.com', name: 'Victim' });
    const update = vi.spyOn(db.user, 'update');

    const response = await put(app, '/api/auth/profile', OWNER_ID, {
      name: 'Renamed',
      id: 'user-victim',
    });

    expect(response.status).toBe(200);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: OWNER_ID } }));
    expect(
      fakeDb()
        .rows('user')
        .find(user => user.id === 'user-victim')?.name
    ).toBe('Victim');
    update.mockRestore();
  });

  it('rejects an unsigned token', async () => {
    const response = await raw(
      'put',
      app,
      '/api/auth/profile',
      { header: 'Bearer a.b.c' },
      {
        name: 'Renamed',
      }
    );

    expect(response.status).toBe(401);
    expect(fakeDb().rows('user')[0]?.name).toBe('Owner');
  });

  it('the route carries its own guard behind the middleware', async () => {
    const response = await raw('put', unguardedApp, '/api/auth/profile', {}, { name: 'Renamed' });

    expect(response.status).toBe(401);
    expect(fakeDb().rows('user')[0]?.name).toBe('Owner');
  });

  it('answers 500 when the service throws', async () => {
    const update = vi.spyOn(db.user, 'update').mockRejectedValueOnce(new Error('db down'));

    const response = await put(app, '/api/auth/profile', OWNER_ID, { name: 'x' });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to update profile');
    update.mockRestore();
  });
});

describe('POST /api/auth/change-password', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
  });

  it('changes the password when the current one is right', async () => {
    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-new-password',
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(String(fakeDb().rows('user')[0]?.password)).not.toBe(PASSWORD_HASH);
  });

  it('answers 400 PASSWORDS_REQUIRED when a field is missing', async () => {
    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('PASSWORDS_REQUIRED');
  });

  it('answers 400 VALIDATION_ERROR for a short new password', async () => {
    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'short',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'VALIDATION_ERROR',
      message: 'New password must be at least 8 characters',
      statusCode: 400,
    });
  });

  it('answers 400 INVALID_PAYLOAD when the current password is wrong', async () => {
    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: 'wrong-horse',
      newPassword: 'a-new-password',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_PAYLOAD',
      message: 'Cannot change password for this account',
      statusCode: 400,
    });
    expect(String(fakeDb().rows('user')[0]?.password)).toBe(PASSWORD_HASH);
  });

  it('cannot change another account password', async () => {
    fakeDb().seed('user', {
      id: 'user-victim',
      email: 'victim@example.com',
      emailVerified: true,
      password: 'irrelevant',
      tokenVersion: 0,
    });
    const update = vi.spyOn(db.user, 'update');

    await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-new-password',
    });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: OWNER_ID } }));
    expect(
      fakeDb()
        .rows('user')
        .find(user => user.id === 'user-victim')?.password
    ).toBe('irrelevant');
    expect(fakeDb().tokenVersionOf('user-victim')).toBe(0);
    update.mockRestore();
  });

  it('answers 500 when the service throws', async () => {
    const findUnique = vi
      .spyOn(db.user, 'findUnique')
      .mockResolvedValueOnce({ tokenVersion: 0 } as never)
      .mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-new-password',
    });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to change password');
    findUnique.mockRestore();
  });

  it('revokes every token issued under the old password', async () => {
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);

    const response = await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-new-password',
    });

    expect(response.status).toBe(200);
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);
    expect((await get(app, '/api/auth/me', OWNER_ID)).status).toBe(401);
  });

  it('revokes a token captured before the change, on a different device', async () => {
    const captured = bearer(OWNER_ID);

    await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-new-password',
    });

    const replay = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${captured}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
    expect(replay.status).toBe(401);
  });

  it('does not revoke when the current password is wrong', async () => {
    await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: 'wrong-horse',
      newPassword: 'a-new-password',
    });

    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);
    expect((await get(app, '/api/auth/me', OWNER_ID)).status).toBe(200);
  });

  it('signs in again with the new password and gets a working token', async () => {
    await post(app, '/api/auth/change-password', OWNER_ID, {
      currentPassword: PASSWORD,
      newPassword: 'a-brand-new-password',
    });

    const login = await post(app, '/api/auth/login', 'anonymous', {
      email: 'owner@example.com',
      password: 'a-brand-new-password',
    });

    expect(login.status).toBe(200);
    const minted = sessionTokenFromResponse(login);
    const after = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${minted}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
    expect(after.status).toBe(200);
    expect(after.body.user.id).toBe(OWNER_ID);
  });
});

describe('POST /api/auth/ws-ticket', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
    wsTicketStore.clear();
  });

  it('issues a ticket bound to the token subject', async () => {
    const response = await post(app, '/api/auth/ws-ticket', OWNER_ID);

    expect(response.status).toBe(200);
    expect(response.body.ticket).toEqual(expect.any(String));
    const entry = wsTicketStore.get(response.body.ticket);
    expect(entry?.principal).toEqual({
      kind: 'user',
      userId: OWNER_ID,
      tokenVersion: 0,
      sessionExpiresAt: expect.any(Number),
    });
    expect(entry!.expiresAt - Date.now()).toBeLessThanOrEqual(30_000);
  });

  it('rejects an unsigned token', async () => {
    const response = await raw('post', app, '/api/auth/ws-ticket', { header: 'Bearer a.b.c' });

    expect(response.status).toBe(401);
    expect(wsTicketStore.size).toBe(0);
  });
});

describe('POST /api/auth/forgot-password', () => {
  beforeEach(() => {
    resetFakeDb();
  });

  it('answers the same 200 for a known and an unknown address', async () => {
    seedUser();

    const known = await post(app, '/api/auth/forgot-password', 'anonymous', {
      email: 'owner@example.com',
    });
    const unknown = await post(app, '/api/auth/forgot-password', 'anonymous', {
      email: 'nobody@example.com',
    });

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual({ ok: true });
    expect(unknown.body).toEqual({ ok: true });
    expect(fakeDb().rows('passwordResetToken')).toHaveLength(1);
  });

  it('answers 400 EMAIL_REQUIRED for a malformed address', async () => {
    const response = await post(app, '/api/auth/forgot-password', 'anonymous', { email: 'x' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'EMAIL_REQUIRED',
      message: 'Valid email is required',
      statusCode: 400,
    });
  });

  const OVERLENGTH_EMAIL = `${'a'.repeat(250)}@example.com`;

  it.each([
    [
      'register',
      '/api/auth/register',
      { password: 'correct-horse-battery', name: 'Owner' },
      'INVALID_PAYLOAD',
    ],
    ['login', '/api/auth/login', { password: 'whatever' }, 'INVALID_PAYLOAD'],
    ['forgot-password', '/api/auth/forgot-password', {}, 'EMAIL_REQUIRED'],
    ['resend-verification', '/api/auth/resend-verification', {}, 'EMAIL_REQUIRED'],
  ])('refuses an over-length address on %s', async (_name, path, extra, code) => {
    const response = await post(app, path, 'anonymous', { email: OVERLENGTH_EMAIL, ...extra });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe(code);
  });

  it('accepts an address at exactly the 254-character limit', async () => {
    const local = 'a'.repeat(254 - '@example.com'.length);
    const atLimit = `${local}@example.com`;
    expect(atLimit).toHaveLength(254);

    const response = await post(app, '/api/auth/forgot-password', 'anonymous', {
      email: atLimit,
    });

    expect(response.status).not.toBe(400);
  });

  it('answers 500 when the service throws', async () => {
    const findUnique = vi.spyOn(db.user, 'findUnique').mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/forgot-password', 'anonymous', {
      email: 'owner@example.com',
    });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to process request');
    findUnique.mockRestore();
  });
});

describe('POST /api/auth/reset-password', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser();
  });

  it('answers 400 PASSWORDS_REQUIRED when the token is missing', async () => {
    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      password: 'a-new-password',
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('PASSWORDS_REQUIRED');
  });

  it('answers 400 INVALID_PAYLOAD for an unknown token', async () => {
    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: 'nope',
      password: 'a-new-password',
    });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_PAYLOAD',
      message: 'Invalid or expired reset token',
      statusCode: 400,
    });
  });

  it('answers 400 INVALID_PAYLOAD for an expired token', async () => {
    fakeDb().seed('passwordResetToken', {
      id: 'reset-1',
      token: hashToken('expired'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() - 1_000),
    });

    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: hashToken('expired'),
      password: 'a-new-password',
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_PAYLOAD');
  });

  it('sets the new password and consumes the token', async () => {
    fakeDb().seed('passwordResetToken', {
      id: 'reset-1',
      token: hashToken('live'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: 'live',
      password: 'a-new-password',
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
    expect(fakeDb().rows('passwordResetToken')).toHaveLength(0);
  });

  it('revokes every session token issued under the old password', async () => {
    const captured = bearer(OWNER_ID);
    fakeDb().seed('passwordResetToken', {
      id: 'reset-1',
      token: hashToken('live'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: 'live',
      password: 'a-new-password',
    });

    expect(response.status).toBe(200);
    expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);

    const replay = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${captured}`)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
    expect(replay.status).toBe(401);
  });

  it('does not consume the token or revoke when no account holds the address', async () => {
    fakeDb().seed('passwordResetToken', {
      id: 'reset-2',
      token: hashToken('orphan'),
      email: 'nobody@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: hashToken('orphan'),
      password: 'a-new-password',
    });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_PAYLOAD');
    expect(fakeDb().rows('passwordResetToken')).toHaveLength(1);
  });

  it('answers 500 when the service throws', async () => {
    const findUnique = vi
      .spyOn(db.passwordResetToken, 'findUnique')
      .mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/reset-password', 'anonymous', {
      token: 'live',
      password: 'a-new-password',
    });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to reset password');
    findUnique.mockRestore();
  });
});

describe('POST /api/auth/verify-email', () => {
  beforeEach(() => {
    resetFakeDb();
    seedUser({ emailVerified: false });
  });

  it('answers 400 VERIFICATION_TOKEN_REQUIRED when the token is missing', async () => {
    const response = await post(app, '/api/auth/verify-email', 'anonymous', {});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'VERIFICATION_TOKEN_REQUIRED',
      message: 'Verification token is required',
      statusCode: 400,
    });
  });

  it('answers 400 INVALID_PAYLOAD for an unknown token', async () => {
    const response = await post(app, '/api/auth/verify-email', 'anonymous', { token: 'nope' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_PAYLOAD',
      message: 'Invalid or expired verification token',
      statusCode: 400,
    });
  });

  it('marks the account verified and consumes the token', async () => {
    fakeDb().seed('emailVerificationToken', {
      id: 'tok-1',
      token: hashToken('live'),
      email: 'owner@example.com',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const response = await post(app, '/api/auth/verify-email', 'anonymous', { token: 'live' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: 'Email verified successfully. You can now log in.',
    });
    expect(fakeDb().rows('user')[0]?.emailVerified).toBe(true);
    expect(fakeDb().rows('emailVerificationToken')).toHaveLength(0);
  });

  it('answers 500 when the service throws', async () => {
    const findUnique = vi
      .spyOn(db.emailVerificationToken, 'findUnique')
      .mockRejectedValueOnce(new Error('db down'));

    const response = await post(app, '/api/auth/verify-email', 'anonymous', { token: 'live' });

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to verify email');
    findUnique.mockRestore();
  });
});

describe('POST /api/auth/google', () => {
  beforeEach(() => {
    resetFakeDb();
  });

  it('answers 400 TOKEN_REQUIRED when no token is sent', async () => {
    const response = await post(app, '/api/auth/google', 'anonymous', {});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'TOKEN_REQUIRED',
      message: 'No token provided',
      statusCode: 400,
    });
  });

  it('answers 401 INVALID_GOOGLE_TOKEN when OAuth is not configured', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');

    const response = await post(app, '/api/auth/google', 'anonymous', { token: 'id-token' });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'INVALID_GOOGLE_TOKEN',
      message: 'Invalid Google token',
      statusCode: 401,
    });
    expect(JSON.stringify(response.body)).not.toContain('GOOGLE_CLIENT');
    vi.unstubAllEnvs();
  });
});
