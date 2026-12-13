import { describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('./test-utils/fakeDbModule');
  return fakeDbModule();
});

vi.mock('../lib/mailer', () => ({
  sendVerificationEmail: vi.fn(async () => {}),
  sendResetPasswordEmail: vi.fn(async () => {}),
}));

import request from 'supertest';
import { AUTH_RATE_LIMITED_PATHS } from '../app';
import { authRouter } from '../routes/auth';
import { CSRF_TOKEN } from './test-utils/authenticatedRequest';

const EXPECTED_PATHS = [
  '/api/auth/login',
  '/api/auth/forgot-password',
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/resend-verification',
  '/api/auth/google',
  '/api/auth/reset-password',
] as const;

describe('AUTH_RATE_LIMITED_PATHS accounts for every credential-guessing route', () => {
  it('lists exactly the seven unauthenticated credential routes', () => {
    expect([...AUTH_RATE_LIMITED_PATHS].sort()).toEqual([...EXPECTED_PATHS].sort());
  });

  it('leaves no unauthenticated POST on authRouter uncovered except logout', () => {
    for (const layer of authRouter.stack) {
      const route = (
        layer as unknown as {
          route?: {
            path?: string;
            methods?: Record<string, boolean>;
            stack?: Array<{ name?: string; handle?: { name?: string } }>;
          };
        }
      ).route;
      if (!route || !route.methods?.post) continue;
      const full = `/api/auth${route.path}`;
      const carriesOwnAuth = (route.stack ?? []).some(
        entry => entry.name === 'authMiddleware' || entry.handle?.name === 'authMiddleware'
      );
      if (carriesOwnAuth) continue;
      if (full === '/api/auth/logout') continue;
      expect(
        (AUTH_RATE_LIMITED_PATHS as readonly string[]).includes(full),
        `${full} guesses a credential without a throttle`
      ).toBe(true);
    }
  });
});

describe('the composed app throttles every listed route', () => {
  for (const path of EXPECTED_PATHS) {
    it(`answers 429 on the 11th rapid POST to ${path}`, async () => {
      vi.resetModules();
      const { createApp } = await import('../app');
      const app = createApp();

      let eleventh: request.Response | undefined;
      for (let attempt = 0; attempt < 11; attempt += 1) {
        const response = await request(app)
          .post(path)
          .set('Cookie', [`csrf-token=${CSRF_TOKEN}`])
          .set('x-csrf-token', CSRF_TOKEN)
          .send({});
        if (attempt < 10) {
          expect(response.status, `attempt ${attempt + 1} to ${path}`).toBe(400);
        } else {
          eleventh = response;
        }
      }

      expect(eleventh?.status).toBe(429);
      expect(eleventh?.body).toEqual({
        error: 'RATE_LIMITED',
        message: 'Too many attempts, please try again later.',
        statusCode: 429,
      });
      const retryAfter = Number(eleventh?.headers['retry-after']);
      expect(Number.isFinite(retryAfter)).toBe(true);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
    });
  }
});
