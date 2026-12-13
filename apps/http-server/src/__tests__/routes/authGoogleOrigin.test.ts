import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

const { verifyIdToken } = vi.hoisted(() => ({
  verifyIdToken: vi.fn(async () => ({ getPayload: () => ({ email: 'ada@example.test' }) })),
}));

vi.mock('google-auth-library', () => ({
  OAuth2Client: class FakeOAuth2Client {
    verifyIdToken = verifyIdToken;
  },
}));

import request from 'supertest';
import { authRouter } from '../../routes/auth';
import { buildApp, CSRF_TOKEN } from '../test-utils/authenticatedRequest';
import { resetFakeDb } from '../test-utils/fakePrisma';

const app = buildApp([{ path: '/api/auth', router: authRouter, auth: false }]);

const FRONTEND = 'https://app.example.test';

function postGoogle(body: Record<string, unknown>, origin?: string): request.Test {
  const pending = request(app)
    .post('/api/auth/google')
    .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
    .set('x-csrf-token', CSRF_TOKEN);
  if (origin !== undefined) pending.set('Origin', origin);
  return pending.send(body);
}

beforeEach(() => {
  resetFakeDb();
  verifyIdToken.mockReset();
  verifyIdToken.mockResolvedValue({
    getPayload: () => ({ email: 'ada@example.test' }),
  } as never);
  vi.stubEnv('GOOGLE_CLIENT_ID', 'dripl-client-id.apps.googleusercontent.com');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'dripl-client-secret');
  vi.stubEnv('FRONTEND_URL', FRONTEND);
  vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/auth/google — same-origin check', () => {
  it('refuses a foreign Origin with 403 before Google is contacted', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' }, 'https://evil.example');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      error: 'FORBIDDEN_ORIGIN',
      message: 'Request origin is not allowed',
      statusCode: 403,
    });
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('admits the configured frontend origin', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' }, FRONTEND);

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ email: 'ada@example.test' });
    expect(verifyIdToken).toHaveBeenCalled();
  });

  it('admits a missing Origin, which is how the server-side callback calls', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' });

    expect(response.status).toBe(200);
    expect(verifyIdToken).toHaveBeenCalled();
  });

  it('refuses a present-but-unparseable Origin', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' }, 'not-an-origin');

    expect(response.status).toBe(403);
    expect(response.body.error).toBe('FORBIDDEN_ORIGIN');
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('refuses the opaque `null` origin a sandboxed iframe sends', async () => {
    const response = await postGoogle({ token: 'a-google-id-token' }, 'null');

    expect(response.status).toBe(403);
    expect(response.body.error).toBe('FORBIDDEN_ORIGIN');
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('matches origins, not prefixes: a superstring of the allowlist is foreign', async () => {
    const response = await postGoogle(
      { token: 'a-google-id-token' },
      'https://app.example.test.evil.example'
    );

    expect(response.status).toBe(403);
    expect(verifyIdToken).not.toHaveBeenCalled();
  });
});
