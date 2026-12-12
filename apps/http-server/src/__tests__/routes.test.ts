import { beforeEach, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import express, { Express, type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import jwt from 'jsonwebtoken';

// `roomRoutes` mounts the production `authMiddleware`, which resolves a token's
// stored generation through `@dripl/db`. The other mounts here use the local
// `testAuthMiddleware` below, which is why only the room cases need this.
vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('./test-utils/fakeDbModule');
  return fakeDbModule();
});

import { fakeDb, resetFakeDb } from './test-utils/fakePrisma';
import { authRouter } from '../routes/auth';
import { filesRouter } from '../routes/files';
import { foldersRouter } from '../routes/folders';
import roomRoutes from '../routes/roomRoutes';
import type { AuthRequest } from '../middlewares/authMiddleware';
import { MAX_FILE_CONTENT_BYTES } from '@dripl/common';

const JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key';

/**
 * The stored token generation this suite's tokens are minted at.
 *
 * `routes.test.ts` hand-rolls its auth guard for files, folders and rooms rather
 * than importing `authMiddleware`, so that guard does not read storage and needs no
 * `User` rows. `roomRoutes` still mounts the real `authMiddleware` behind it, so the
 * room cases do need one -- `resetFakeDb()` plus `seedRoomsUser()` below. Both
 * tokens are signed with an explicit `ver` matching the stored generation; the real
 * revocation check is covered in `middlewares.test.ts` and the real routes in
 * `routes/*.test.ts`, and a second copy of it here would only be another thing to
 * keep in step.
 */
const TOKEN_VERSION = 0;

const testAuthMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    (req as AuthRequest).userId = decoded.userId;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

function createTestApp(): Express {
  const app: Express = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(cookieParser());
  app.use(
    cors({
      origin: '*',
      credentials: true,
    })
  );
  app.use('/api/auth', authRouter);
  app.use('/api/files', testAuthMiddleware, filesRouter);
  app.use('/api/folders', testAuthMiddleware, foldersRouter);
  app.use('/api/rooms', testAuthMiddleware, roomRoutes);
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  return app;
}

const app = createTestApp();

/**
 * The account the room cases' tokens belong to.
 *
 * `roomRoutes` mounts the production `authMiddleware` even when a caller has
 * already been authenticated upstream, and that middleware refuses a token whose
 * subject has no stored generation. Without this row the room cases would answer
 * 401 from the guard rather than the 413 or 404 they are about.
 */
function seedRoomsUser(): void {
  fakeDb().seed('user', {
    id: 'user-1',
    email: 'user-1@example.com',
    tokenVersion: TOKEN_VERSION,
  });
}

describe('HTTP Server Routes', () => {
  beforeEach(() => {
    resetFakeDb();
    seedRoomsUser();
  });
  describe('GET /health', () => {
    it('should return 200 with status ok', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    });
  });

  describe('POST /api/auth/register', () => {
    it('should return 400 when email is missing', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ password: 'testpassword123' });
      expect(res.status).toBe(400);
    });

    it('should return 400 when password is too short', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ email: 'test@example.com', password: 'short' });
      expect(res.status).toBe(400);
    });

    it('should return 400 for invalid email format', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ email: 'invalid-email', password: 'testpassword123' });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/auth/login', () => {
    it('should return 400 when email is missing', async () => {
      const res = await request(app).post('/api/auth/login').send({ password: 'testpassword123' });
      expect(res.status).toBe(400);
    });

    it('should return 400 when password is missing', async () => {
      const res = await request(app).post('/api/auth/login').send({ email: 'test@example.com' });
      expect(res.status).toBe(400);
    });
  });

  describe('GET /api/files', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get('/api/files');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /api/files', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).post('/api/files').send({ name: 'Test' });
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/folders', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get('/api/folders');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /api/folders', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).post('/api/folders').send({ name: 'Test' });
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/rooms', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get('/api/rooms');
      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/rooms/:slug', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).get('/api/rooms/testslug');
      expect(res.status).toBe(401);
    });
  });

  describe('POST /api/rooms', () => {
    it('should return 401 without auth token', async () => {
      const res = await request(app).post('/api/rooms').send({ name: 'Test Room' });
      expect(res.status).toBe(401);
    });

    it('returns 413 PAYLOAD_TOO_LARGE for content over the byte limit', async () => {
      const token = jwt.sign({ userId: 'user-1', ver: TOKEN_VERSION }, JWT_SECRET, {
        expiresIn: '1h',
      });
      const res = await request(app)
        .post('/api/rooms')
        .set('Authorization', `Bearer ${token}`)
        // Not a valid scene either: size-before-semantics means the 413 must
        // win over the 400 the schema would report.
        .send({ name: 'Big Room', content: 'x'.repeat(MAX_FILE_CONTENT_BYTES + 1) });
      expect(res.status).toBe(413);
      expect(res.body.error).toBe('PAYLOAD_TOO_LARGE');
    });
  });

  describe('PUT /api/rooms/:slug', () => {
    it('returns 413 PAYLOAD_TOO_LARGE for content over the byte limit', async () => {
      const token = jwt.sign({ userId: 'user-1', ver: TOKEN_VERSION }, JWT_SECRET, {
        expiresIn: '1h',
      });
      const res = await request(app)
        .put('/api/rooms/test-room')
        .set('Authorization', `Bearer ${token}`)
        .send({ content: 'x'.repeat(MAX_FILE_CONTENT_BYTES + 1) });
      expect(res.status).toBe(413);
      expect(res.body.error).toBe('PAYLOAD_TOO_LARGE');
    });
  });
});
