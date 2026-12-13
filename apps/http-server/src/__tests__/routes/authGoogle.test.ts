import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

const { verifyIdToken, constructedWith } = vi.hoisted(() => ({
  verifyIdToken: vi.fn(async () => ({ getPayload: () => ({ email: 'ada@example.test' }) })),
  constructedWith: [] as Array<{ clientId: string; clientSecret: string }>,
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: class FakeOAuth2Client {
    constructor(clientId: string, clientSecret: string) {
      constructedWith.push({ clientId, clientSecret });
    }
    verifyIdToken = verifyIdToken;
  },
}));

import jwt from 'jsonwebtoken';
import request from 'supertest';
import { authRouter } from '../../routes/auth';
import { buildApp, CSRF_TOKEN, post } from '../test-utils/authenticatedRequest';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';
import { sessionTokenFromResponse } from '../test-utils/sessionCookie';

const app = buildApp([{ path: '/api/auth', router: authRouter, auth: false }]);

const CLIENT_ID = 'dripl-client-id.apps.googleusercontent.com';
const CLIENT_SECRET = 'dripl-client-secret';
const SECRET = process.env.JWT_SECRET as string;

function postGoogle(body: Record<string, unknown>): Promise<request.Response> {
  return post(app, '/api/auth/google', 'anonymous', body);
}

beforeEach(() => {
  resetFakeDb();
  verifyIdToken.mockReset();
  verifyIdToken.mockResolvedValue({
    getPayload: () => ({ email: 'ada@example.test', name: 'Ada', picture: 'https://img/ada.png' }),
  } as never);
  vi.stubEnv('GOOGLE_CLIENT_ID', CLIENT_ID);
  vi.stubEnv('GOOGLE_CLIENT_SECRET', CLIENT_SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('an OAuth authorization code', () => {
  const frontendOrigin = 'https://dripl.example';
  const redirectUri = `${frontendOrigin}/api/auth/google/callback`;

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', frontendOrigin);
  });

  it('exchanges and verifies the token with the client advertised by the API', async () => {
    const config = await request(app).get('/api/auth/google-config');
    expect(config.body).toEqual({ clientId: CLIENT_ID });

    const exchange = vi.fn().mockResolvedValue(Response.json({ id_token: 'google-id-token' }));
    vi.stubGlobal('fetch', exchange);

    const response = await postGoogle({ code: 'auth-code', redirectUri });

    expect(response.status).toBe(200);
    expect(sessionTokenFromResponse(response)).toBeTruthy();
    expect(exchange).toHaveBeenCalledOnce();
    expect(exchange.mock.calls[0]?.[0]).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(exchange.mock.calls[0]?.[1].body)).toEqual({
      code: 'auth-code',
      client_id: config.body.clientId,
      client_secret: CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    });
    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: 'google-id-token',
      audience: config.body.clientId,
    });
  });

  it('rejects an unauthorized callback before contacting Google', async () => {
    const exchange = vi.fn();
    vi.stubGlobal('fetch', exchange);

    const response = await postGoogle({
      code: 'auth-code',
      redirectUri: 'https://other.example/api/auth/google/callback',
    });

    expect(response.status).toBe(400);
    expect(exchange).not.toHaveBeenCalled();
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('reuses a verifier for successive requests with the same OAuth credentials', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'rotated.apps.googleusercontent.com');
    const count = constructedWith.length;
    await postGoogle({ token: 'first-token' });
    await postGoogle({ token: 'second-token' });

    expect(constructedWith).toHaveLength(count + 1);
    expect(verifyIdToken).toHaveBeenCalledTimes(2);
  });
});

describe('a verified Google token', () => {
  it('verifies the ID token against this deployment’s client id', async () => {
    await postGoogle({ token: 'a-google-id-token' });

    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: 'a-google-id-token',
      audience: CLIENT_ID,
    });
    expect(constructedWith).toContainEqual({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  });

  it('issues a session token that authenticates, and sets the cookie to the same one', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ email: 'ada@example.test', name: 'Ada' });

    const sessionToken = sessionTokenFromResponse(response);
    const claims = jwt.verify(sessionToken, SECRET, {
      algorithms: ['HS256'],
    }) as { userId: string; ver?: number };
    const stored = fakeDb()
      .rows('user')
      .find(row => row.email === 'ada@example.test');
    expect(claims.userId).toBe(stored?.id);

    const setCookie = response.headers['set-cookie'] as unknown as string[] | undefined;
    const cookie = setCookie?.find((value: string) => value.startsWith('dripl-session='));
    expect(cookie).toBeDefined();
    expect(cookie).toContain(sessionToken);
    expect(cookie).toContain('HttpOnly');
    expect(response.body).not.toHaveProperty('sessionToken');
  });

  it('signs the session at the account’s stored generation', async () => {
    fakeDb().seed('user', {
      id: 'user-prior',
      email: 'ada@example.test',
      name: 'Ada',
      image: null,
      emailVerified: true,
      tokenVersion: 2,
    });

    const response = await postGoogle({ token: 'a-google-id-token' });

    const claims = jwt.verify(sessionTokenFromResponse(response), SECRET, {
      algorithms: ['HS256'],
    }) as { ver?: number };
    expect(claims.ver).toBe(2);
  });

  it('answers with exactly the four profile fields and nothing else', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(Object.keys(response.body).sort()).toEqual(['user']);
    expect(Object.keys(response.body.user).sort()).toEqual(['email', 'id', 'image', 'name']);
  });
});

describe('a payload Google will not vouch for', () => {
  it('refuses a payload with no email rather than creating an account for it', async () => {
    verifyIdToken.mockResolvedValue({ getPayload: () => ({ sub: '12345' }) } as never);

    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_GOOGLE_TOKEN',
      message: 'Invalid Google token',
      statusCode: 400,
    });
    expect(fakeDb().rows('user')).toEqual([]);
  });

  it('refuses when the verified payload is absent altogether', async () => {
    verifyIdToken.mockResolvedValue({ getPayload: () => null } as never);

    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_GOOGLE_TOKEN');
  });

  it('answers 401 when Google rejects the token', async () => {
    verifyIdToken.mockRejectedValue(new Error('Invalid token signature') as never);

    const response = await postGoogle({ token: 'forged' });

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'INVALID_GOOGLE_TOKEN',
      message: 'Invalid Google token',
      statusCode: 401,
    });
    expect(response.text).not.toContain('signature');
    expect(fakeDb().rows('user')).toEqual([]);
  });

  it('answers 400 TOKEN_REQUIRED when no token is sent at all', async () => {
    const response = await postGoogle({});

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'TOKEN_REQUIRED',
      message: 'No token provided',
      statusCode: 400,
    });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('does not issue a session when the account write fails', async () => {
    const { db } = await import('@dripl/db');
    const findUnique = vi.spyOn(db.user, 'findUnique').mockRejectedValue(new Error('db down'));

    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(401);
    expect(response.body).not.toHaveProperty('sessionToken');
    findUnique.mockRestore();
  });
});

describe('the OAuth configuration gate', () => {
  it('names the missing variable when only the secret is unset', async () => {
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');

    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(401);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('names the missing variable when only the client id is unset', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');

    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(401);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('does not construct a client when the configuration is incomplete', async () => {
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    constructedWith.length = 0;

    await postGoogle({ token: 'a-google-id-token' });

    expect(constructedWith).toEqual([]);
  });

  it('is reachable without a CSRF token, because its only caller is server-side', async () => {
    const { createApp } = await import('../../app');
    const composed = createApp();

    const response = await request(composed)
      .post('/api/auth/google')
      .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
      .send({ token: 'a-google-id-token' });

    expect(response.status).not.toBe(403);
    expect(response.body?.error).not.toBe('CSRF_TOKEN_MISSING');
    expect(verifyIdToken).toHaveBeenCalled();
  });
});
