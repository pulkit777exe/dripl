import { afterAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@upstash/redis', () => ({ Redis: class FakeRedis {} }));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class FakeRatelimit {
    static slidingWindow() {
      return {};
    }
    async limit() {
      return { success: true, remaining: 999, reset: Date.now() + 60_000 };
    }
  },
}));

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('./test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

import { createApp } from '../app';
import { authRouter } from '../routes/auth';
import { wsTicketRouter } from '../routes/wsTickets';
import { CSRF_TOKEN } from './test-utils/authenticatedRequest';

const app = createApp();

const STATE_CHANGING: ReadonlyArray<readonly [method: string, path: string, body: unknown]> = [
  ['post', '/api/auth/register', { email: 'a@example.com', password: 'password123' }],
  ['post', '/api/auth/login', { email: 'a@example.com', password: 'x' }],
  ['post', '/api/auth/logout', {}],
  ['post', '/api/auth/google', { token: 'an-id-token' }],
  ['post', '/api/auth/forgot-password', { email: 'a@example.com' }],
  ['post', '/api/auth/reset-password', { token: 't', password: 'password123' }],
  ['post', '/api/auth/verify-email', { token: 't' }],
  ['post', '/api/auth/resend-verification', { email: 'a@example.com' }],
  ['post', '/api/auth/change-password', { currentPassword: 'x', newPassword: 'password123' }],
  ['post', '/api/auth/ws-ticket', {}],
  ['put', '/api/auth/profile', { name: 'Renamed' }],
];

function crossSite(method: string, path: string, body: unknown): request.Test {
  const pending = request(app)[method as 'post' | 'put'](path);
  return pending.set('Cookie', [`csrf-token=${CSRF_TOKEN}`]).send(body as object);
}

describe('every state-changing auth route refuses a cross-site POST', () => {
  for (const [method, path, body] of STATE_CHANGING) {
    if (path === '/api/auth/google') continue;
    it(`refuses ${method.toUpperCase()} ${path} without the CSRF header`, async () => {
      const response = await crossSite(method, path, body);

      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ error: 'CSRF_TOKEN_MISSING' });
    });
  }

  it('accepts the same request shape once the header is present', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
      .set('x-csrf-token', CSRF_TOKEN)
      .send({ email: 'nobody@example.test', password: 'x' });

    expect(response.status).not.toBe(403);
  });

  it('does not require CSRF on a safe method', async () => {
    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(401);
  });
});

describe('DEFECT: POST /api/auth/google is not CSRF-guarded', () => {
  it('answers 200 to a cross-site POST, which is the defect', async () => {
    const response = await crossSite('post', '/api/auth/google', { token: 'an-id-token' });

    expect(response.status).not.toBe(403);
  });
});

describe('PUT /api/auth/profile is CSRF-guarded', () => {
  it('refuses a cross-site PUT without the CSRF header', async () => {
    const response = await crossSite('put', '/api/auth/profile', { name: 'Renamed' });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: 'CSRF_TOKEN_MISSING' });
  });

  it('accepts the same PUT once the header is present', async () => {
    const { signToken } = await import('@dripl/utils/auth');
    const { fakeDb } = await import('./test-utils/fakePrisma');
    fakeDb().seed('user', {
      id: 'user-guarded',
      email: 'guarded@example.test',
      name: 'Original',
      image: null,
      emailVerified: true,
      tokenVersion: 0,
    });

    const response = await request(app)
      .put('/api/auth/profile')
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`, `dripl-session=${signToken('user-guarded', 0)}`])
      .set('x-csrf-token', CSRF_TOKEN)
      .send({ name: 'Renamed with a header' });

    expect(response.status).toBe(200);
    expect(response.body.user.name).toBe('Renamed with a header');
  });
});

describe('POST /api/auth/verify-email is CSRF-guarded', () => {
  it('refuses a cross-site POST without the CSRF header', async () => {
    const response = await crossSite('post', '/api/auth/verify-email', { token: 'guessed' });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ error: 'CSRF_TOKEN_MISSING' });
  });

  it('reaches the handler once the header is present', async () => {
    const response = await request(app)
      .post('/api/auth/verify-email')
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
      .set('x-csrf-token', CSRF_TOKEN)
      .send({});

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('VERIFICATION_TOKEN_REQUIRED');
  });
});

describe('the other routers are guarded at the mount, not by a list', () => {
  for (const path of ['/api/files', '/api/folders', '/api/rooms', '/api/share', '/api/images']) {
    it(`refuses a cross-site POST to ${path}`, async () => {
      const response = await request(app)
        .post(path)
        .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
        .send({});

      expect(response.status).toBe(403);
      expect(response.body.error).toBe('CSRF_TOKEN_MISSING');
    });
  }

  it('leaves reads on those routers alone', async () => {
    const response = await request(app).get('/api/files');

    expect(response.status).toBe(401);
  });
});

const KNOWN_UNGUARDED = ['/api/auth/google'] as const;

describe('the enumeration above accounts for every state-changing route', () => {
  it('matches the routers’ own route tables exactly', () => {
    const onRouter: string[] = [];

    for (const router of [authRouter, wsTicketRouter]) {
      for (const layer of router.stack) {
        const route = layer.route;
        if (!route) continue;
        const methods = (route as unknown as { methods?: Record<string, boolean> }).methods ?? {};
        for (const method of Object.keys(methods)) {
          if (method === 'get' || method === 'head' || method === 'options') continue;
          onRouter.push(`/api/auth${route.path}`);
        }
      }
    }

    const accounted = [
      ...new Set([...STATE_CHANGING.map(([, path]) => path), ...KNOWN_UNGUARDED]),
    ].sort();
    expect(accounted).toEqual([...onRouter].sort());
  });

  it('still describes exactly the routes the composition root leaves unguarded', async () => {
    for (const path of KNOWN_UNGUARDED) {
      const method = path.endsWith('/profile') ? 'put' : 'post';
      const response = await crossSite(method, path, {});
      expect(response.status, `${method.toUpperCase()} ${path}`).not.toBe(403);
    }
  });
});

afterAll(() => {
  vi.restoreAllMocks();
});
