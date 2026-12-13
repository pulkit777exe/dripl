vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { signToken } from '@dripl/utils/auth';
import { authRouter } from '../../routes/auth';
import { wsTicketRouter } from '../../routes/wsTickets';
import {
  buildApp,
  CSRF_TOKEN,
  OWNER_ID,
  post,
  put,
  raw,
  seedSessionUser,
} from '../test-utils/authenticatedRequest';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';
import { sessionTokenFromResponse } from '../test-utils/sessionCookie';

const SECRET = process.env.JWT_SECRET as string;

const CURRENT_PASSWORD = 'correct-horse-battery';
const NEW_PASSWORD = 'a-brand-new-password';
const PASSWORD_HASH = '$2b$04$pA5.tEVDbnm5/Fjfh5oak.113hkIlviYqyx4jGDOHNwB37Xz/chiu';

const app = buildApp([
  { path: '/api/auth', router: authRouter, auth: false },
  { path: '/api/auth', router: wsTicketRouter, auth: false },
]);

const tokenAt = (generation: number): string => signToken(OWNER_ID, generation);

const asHeader = (token: string): string => `Bearer ${token}`;

async function statusFor(token: string, path = '/api/auth/me'): Promise<number> {
  const response = await request(app)
    .get(path)
    .set('Authorization', `Bearer ${token}`)
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`]);
  return response.status;
}

describe('session token revocation, end to end', () => {
  beforeEach(() => {
    resetFakeDb();
    seedSessionUser(OWNER_ID, { password: PASSWORD_HASH, emailVerified: true });
  });

  describe('logout', () => {
    it('invalidates a token that was captured before the logout', async () => {
      const captured = tokenAt(0);
      expect(await statusFor(captured)).toBe(200);

      const logout = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${captured}`)
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .set('x-csrf-token', CSRF_TOKEN);
      expect(logout.status).toBe(200);

      expect(await statusFor(captured)).toBe(401);
    });

    it('invalidates it through the cookie transport too, since it is the same token', async () => {
      const captured = tokenAt(0);
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${captured}`)
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .set('x-csrf-token', CSRF_TOKEN);

      const viaCookie = await request(app)
        .get('/api/auth/me')
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`, `dripl-session=${captured}`]);
      expect(viaCookie.status).toBe(401);
    });

    it('invalidates tokens on other devices, which is what per-account revocation means', async () => {
      const phone = tokenAt(0);
      const laptop = tokenAt(0);
      expect(phone).toBe(laptop);

      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${phone}`)
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .set('x-csrf-token', CSRF_TOKEN);

      expect(await statusFor(laptop)).toBe(401);
    });

    it('lets the user sign in again and mint a token that works', async () => {
      const first = tokenAt(0);
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${first}`)
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .set('x-csrf-token', CSRF_TOKEN);
      expect(await statusFor(first)).toBe(401);

      const login = await post(app, '/api/auth/login', 'anonymous', {
        email: `${OWNER_ID}@example.com`,
        password: CURRENT_PASSWORD,
      });
      expect(login.status).toBe(200);

      const minted = sessionTokenFromResponse(login);
      expect(await statusFor(minted)).toBe(200);

      const claims = jwt.verify(minted, SECRET, { algorithms: ['HS256'] }) as { ver?: number };
      expect(claims.ver).toBe(1);
    });

    it('moves the generation forward exactly one step', async () => {
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);

      await post(app, '/api/auth/logout', OWNER_ID);
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);
    });

    it('does not advance the generation for a token that is already revoked', async () => {
      const stale = tokenAt(0);

      await post(app, '/api/auth/logout', OWNER_ID);
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);

      const replayed = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', asHeader(stale))
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .set('x-csrf-token', CSRF_TOKEN);
      expect(replayed.status).toBe(200);
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);
    });

    it('keeps accepting a token issued before the column existed, until the account revokes', async () => {
      const preColumn = jwt.sign({ userId: OWNER_ID }, SECRET, {
        expiresIn: '7d',
        algorithm: 'HS256',
      });

      expect(await statusFor(preColumn)).toBe(200);

      await post(app, '/api/auth/logout', OWNER_ID);

      expect(await statusFor(preColumn)).toBe(401);
    });
  });

  describe('change-password', () => {
    it('invalidates a token that was captured before the change', async () => {
      const captured = tokenAt(0);
      expect(await statusFor(captured)).toBe(200);

      const response = await post(app, '/api/auth/change-password', OWNER_ID, {
        currentPassword: CURRENT_PASSWORD,
        newPassword: NEW_PASSWORD,
      });
      expect(response.status).toBe(200);

      expect(await statusFor(captured)).toBe(401);
      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(1);
    });

    it('invalidates a token from another device, since the credential changed', async () => {
      const attackerLaptop = tokenAt(0);

      await post(app, '/api/auth/change-password', OWNER_ID, {
        currentPassword: CURRENT_PASSWORD,
        newPassword: NEW_PASSWORD,
      });

      expect(await statusFor(attackerLaptop)).toBe(401);
    });

    it('does not revoke when the change is refused', async () => {
      await post(app, '/api/auth/change-password', OWNER_ID, {
        currentPassword: 'not-the-password',
        newPassword: NEW_PASSWORD,
      });

      expect(fakeDb().tokenVersionOf(OWNER_ID)).toBe(0);
      expect(await statusFor(tokenAt(0))).toBe(200);
    });

    it('does not revoke another account when the body names a different user', async () => {
      seedSessionUser('user-victim');
      const victimToken = signToken('user-victim', 0);

      await put(app, '/api/auth/profile', OWNER_ID, { id: 'user-victim', name: 'Renamed' });
      await post(app, '/api/auth/change-password', OWNER_ID, {
        currentPassword: CURRENT_PASSWORD,
        newPassword: NEW_PASSWORD,
      });

      expect(fakeDb().tokenVersionOf('user-victim')).toBe(0);
      expect(await statusFor(victimToken)).toBe(200);
    });
  });

  describe('every route that accepts a session token', () => {
    const guarded: ReadonlyArray<readonly [label: string, path: string]> = [
      ['GET /api/auth/me', '/api/auth/me'],
    ];

    for (const [label, path] of guarded) {
      it(`refuses a revoked token at ${label}`, async () => {
        expect(await statusFor(tokenAt(0), path)).toBe(200);
        await post(app, '/api/auth/logout', OWNER_ID);
        expect(await statusFor(tokenAt(0), path)).toBe(401);
      });
    }

    it('refuses a revoked token at POST /api/auth/ws-ticket', async () => {
      const mint = async (token: string): Promise<number> => {
        const response = await request(app)
          .post('/api/auth/ws-ticket')
          .set('Authorization', `Bearer ${token}`)
          .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
          .set('x-csrf-token', CSRF_TOKEN);
        return response.status;
      };

      expect(await mint(tokenAt(0))).toBe(200);
      await post(app, '/api/auth/logout', OWNER_ID);
      expect(await mint(tokenAt(0))).toBe(401);
    });

    it('refuses a revoked token at PUT /api/auth/profile', async () => {
      expect((await put(app, '/api/auth/profile', OWNER_ID, { name: 'Before' })).status).toBe(200);
      await post(app, '/api/auth/logout', OWNER_ID);
      expect((await put(app, '/api/auth/profile', OWNER_ID, { name: 'After' })).status).toBe(401);
      expect(fakeDb().rows('user')[0]?.name).toBe('Before');
    });

    it('refuses a revoked token when only the cookie is present', async () => {
      const captured = tokenAt(0);
      await post(app, '/api/auth/logout', OWNER_ID);

      const response = await request(app)
        .get('/api/auth/me')
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`, `dripl-session=${captured}`]);
      expect(response.status).toBe(401);
      expect(response.body.error).toBe('UNAUTHORIZED');
    });

    it('refuses a revoked token presented with the wrong scheme', async () => {
      const captured = tokenAt(0);
      await post(app, '/api/auth/logout', OWNER_ID);

      const forged = await raw('get', app, '/api/auth/me', { header: `Basic ${captured}` });
      expect(forged.status).toBe(401);
    });
  });

  describe('failure modes', () => {
    it('refuses a token whose account has been deleted', async () => {
      const orphan = tokenAt(0);
      expect(await statusFor(orphan)).toBe(200);

      fakeDb().rows('user').splice(0, 1);

      expect(await statusFor(orphan)).toBe(401);
    });

    it('fails closed when the revocation check cannot be performed', async () => {
      const captured = tokenAt(0);
      const findUnique = vi
        .spyOn(fakeDb().db.user, 'findUnique')
        .mockRejectedValueOnce(new Error('connection terminated'));

      const status = await statusFor(captured);
      expect(status).toBe(401);
      findUnique.mockRestore();
    });

    it('refuses a token minted at a generation ahead of storage', async () => {
      const fromTheFuture = tokenAt(99);

      expect(await statusFor(fromTheFuture)).toBe(401);
    });
  });
});
