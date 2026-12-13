import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

import {
  createInternalRouter,
  issueWsTicket,
  redeemTicket,
  wsTicketStore,
  wsTicketRouter,
} from '../../routes/wsTickets';
import { signToken } from '@dripl/utils/auth';
import {
  buildApp,
  CSRF_TOKEN,
  OWNER_ID,
  post,
  seedSessionUser,
} from '../test-utils/authenticatedRequest';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';

const INTERNAL_SECRET = 'the-internal-secret';

const app = buildApp([{ path: '/api/auth', router: wsTicketRouter, auth: false }]);

function internalApp(): express.Express {
  const instance = express();
  instance.use(express.json());
  instance.use('/internal', createInternalRouter());
  return instance;
}

async function redeem(ticket: unknown, secret = INTERNAL_SECRET): Promise<request.Response> {
  const pending = request(internalApp()).post('/internal/validate-ticket').send({ ticket });
  return secret === null ? pending : pending.set('x-internal-secret', secret);
}

function userPrincipal(userId = OWNER_ID) {
  return { kind: 'user' as const, userId, tokenVersion: 0, sessionExpiresAt: Date.now() + 60_000 };
}

beforeEach(() => {
  wsTicketStore.clear();
  vi.stubEnv('INTERNAL_SECRET', INTERNAL_SECRET);
  resetFakeDb();
  seedSessionUser(OWNER_ID);
});

describe('authenticated ticket redemption', () => {
  it('rejects and consumes a ticket issued before a session was revoked', async () => {
    const ticket = issueWsTicket(userPrincipal());
    seedSessionUser(OWNER_ID, { tokenVersion: 1 });

    await expect(redeemTicket(ticket)).resolves.toBeNull();
    expect(wsTicketStore.has(ticket)).toBe(false);
    await expect(redeemTicket(ticket)).resolves.toBeNull();
  });

  it('rejects an expired session even before the ticket deadline', async () => {
    const ticket = issueWsTicket({ ...userPrincipal(), sessionExpiresAt: Date.now() - 1 });
    await expect(redeemTicket(ticket)).resolves.toBeNull();
  });

  it('rejects old unbound user tickets and accepts newly issued tickets', async () => {
    wsTicketStore.set('legacy-ticket', {
      principal: { kind: 'user', userId: OWNER_ID } as ReturnType<typeof userPrincipal>,
      expiresAt: Date.now() + 30_000,
    });
    await expect(redeemTicket('legacy-ticket')).resolves.toBeNull();

    const principal = userPrincipal();
    await expect(redeemTicket(issueWsTicket(principal))).resolves.toEqual(principal);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('POST /api/auth/ws-ticket', () => {
  it('binds the ticket to the session token’s subject', async () => {
    const response = await post(app, '/api/auth/ws-ticket', OWNER_ID);

    expect(response.status).toBe(200);
    expect(response.body.ticket).toEqual(expect.any(String));

    const entry = wsTicketStore.get(response.body.ticket);
    expect(entry?.principal).toEqual({ ...userPrincipal(), sessionExpiresAt: expect.any(Number) });
  });

  it('gives the ticket a short expiry from the moment it is issued', async () => {
    const before = Date.now();
    const response = await post(app, '/api/auth/ws-ticket', OWNER_ID);

    const entry = wsTicketStore.get(response.body.ticket);
    expect(entry?.expiresAt).toBeGreaterThan(before);
    expect(entry?.expiresAt).toBeLessThanOrEqual(before + 60_000);
  });

  it('refuses to mint a ticket for a session whose account has been deleted', async () => {
    const token = `Bearer ${signToken(OWNER_ID, 0)}`;
    fakeDb().rows('user').splice(0, 1);

    const response = await request(app)
      .post('/api/auth/ws-ticket')
      .set('Authorization', token)
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
      .set('x-csrf-token', CSRF_TOKEN);

    expect(response.status).toBe(401);
    expect(wsTicketStore.size).toBe(0);
  });
});

describe('POST /internal/validate-ticket — single use', () => {
  it('resolves a live ticket to its principal exactly once', async () => {
    const principal = userPrincipal();
    const ticket = issueWsTicket(principal);

    const first = await redeem(ticket);
    expect(first.status).toBe(200);
    expect(first.body).toEqual(principal);

    const replay = await redeem(ticket);
    expect(replay.status).toBe(401);
    expect(replay.body).toEqual({ error: 'Invalid or expired ticket' });
  });

  it('round-trips a share principal with its scope intact', async () => {
    const ticket = issueWsTicket({
      kind: 'share',
      fileId: 'file-7',
      token: 'share-token',
      permission: 'view',
    });

    const response = await redeem(ticket);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      kind: 'share',
      fileId: 'file-7',
      token: 'share-token',
      permission: 'view',
    });
  });

  it('refuses a ticket that was never issued', async () => {
    const response = await redeem('not-a-real-ticket');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({ error: 'Invalid or expired ticket' });
  });

  it('answers 400 for a body that is not a usable ticket string', async () => {
    for (const ticket of [undefined, null, 42, { token: 'x' }, '', 'x'.repeat(513)]) {
      const response = await redeem(ticket);
      expect(response.status, JSON.stringify(ticket)?.slice(0, 40)).toBe(400);
      expect(response.body).toEqual({ error: 'Ticket is required' });
    }
  });

  it('accepts a ticket at exactly the length ceiling', async () => {
    const ticket = 'y'.repeat(512);

    const response = await redeem(ticket);

    expect(response.status).toBe(401);
  });
});

describe('the ticket expiry deadline is enforced', () => {
  it('refuses an expired ticket with the same answer as an unknown one', async () => {
    const expired = 'expired-ticket';
    wsTicketStore.set(expired, {
      principal: userPrincipal(),
      expiresAt: Date.now() - 1,
    });

    const response = await redeem(expired);
    const unknown = await redeem('never-issued');

    expect(response.status).toBe(401);
    expect(response.body).toEqual(unknown.body);
  });

  it('removes an expired ticket when it refuses it', async () => {
    const expired = 'expired-ticket';
    wsTicketStore.set(expired, {
      principal: userPrincipal(),
      expiresAt: Date.now() - 1,
    });

    await redeem(expired);

    expect(wsTicketStore.has(expired)).toBe(false);
  });

  it('still honours a ticket whose deadline has not passed', async () => {
    const live = issueWsTicket(userPrincipal());

    const response = await redeem(live);

    expect(response.status).toBe(200);
  });
});

describe('the ticket store is bounded', () => {
  it('evicts the oldest ticket rather than growing past the cap', async () => {
    const oldest = issueWsTicket(userPrincipal('first'));
    for (let index = 0; index < 10_000; index += 1) {
      issueWsTicket(userPrincipal(`filler-${index}`));
    }

    expect(wsTicketStore.has(oldest)).toBe(false);
    expect(wsTicketStore.size).toBeLessThanOrEqual(10_000);
  });

  it('sweeps expired tickets on its interval', async () => {
    vi.useFakeTimers();
    try {
      vi.resetModules();
      const fresh = await import('../../routes/wsTickets');

      fresh.wsTicketStore.set('stale-ticket', {
        principal: userPrincipal(),
        expiresAt: Date.now() - 1_000,
      });
      fresh.wsTicketStore.set('live-ticket', {
        principal: userPrincipal(),
        expiresAt: Date.now() + 600_000,
      });

      await vi.advanceTimersByTimeAsync(60_000);

      expect(fresh.wsTicketStore.has('stale-ticket')).toBe(false);
      expect(fresh.wsTicketStore.has('live-ticket')).toBe(true);
    } finally {
      vi.useRealTimers();
      vi.resetModules();
    }
  });
});
