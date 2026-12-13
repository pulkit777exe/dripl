import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {
      return {};
    }
    async limit() {
      return { success: true, remaining: 999, reset: Date.now() + 60_000 };
    }
  },
}));
vi.mock('@upstash/redis', () => ({ Redis: class {} }));

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

import express from 'express';
import request from 'supertest';
import { shareRouter } from '../../routes/share';
import { ShareService } from '../../services/shareService';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';

function app(): express.Express {
  const instance = express();
  instance.use(express.json());
  instance.use('/api/share', shareRouter);
  return instance;
}

const OWNER_ID = 'user-owner';
const FILE_ID = 'file-1';
const TOKEN = 'share-token-value';

const ELEMENT = { id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 80 };

function seedFile(overrides: Record<string, unknown> = {}): void {
  fakeDb().seed('file', {
    id: FILE_ID,
    userId: OWNER_ID,
    name: 'Shared canvas',
    content: JSON.stringify([ELEMENT]),
    folderId: null,
    preview: null,
    shareToken: TOKEN,
    sharePermission: 'view',
    shareExpiresAt: null,
    ...overrides,
  });
}

beforeEach(() => {
  resetFakeDb();
  seedFile();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/share/:token — the resolved share', () => {
  it('serves the scene, the stored permission and no owner-side columns', async () => {
    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.body.data.permission).toBe('view');
    expect(response.body.data.elements).toEqual([ELEMENT]);
    expect(response.body.data.file).toEqual({
      id: FILE_ID,
      name: 'Shared canvas',
      updatedAt: expect.any(String),
    });
    expect(response.body.data.file).not.toHaveProperty('content');
    expect(response.body.data.file).not.toHaveProperty('userId');
    expect(response.body.data.file).not.toHaveProperty('shareToken');
  });

  it('marks the scene as uncacheable', async () => {
    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 404 for a file whose share was revoked', async () => {
    seedFile({ shareToken: TOKEN, sharePermission: null });

    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'Share link not found',
      statusCode: 404,
    });
    expect(response.text).not.toContain('el-1');
  });

  it('answers 404 for a token that matches no file', async () => {
    const response = await request(app()).get('/api/share/never-issued');

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Share link not found');
  });

  it('answers 410 EXPIRED for an elapsed expiry, and still serves the row it names', async () => {
    seedFile({ shareExpiresAt: new Date(Date.now() - 1_000) });

    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(410);
    expect(response.body).toEqual({
      error: 'EXPIRED',
      message: 'Share link has expired',
      statusCode: 410,
    });
    expect(response.body).not.toHaveProperty('elements');
    expect(response.body).not.toHaveProperty('file');
  });

  it('does not treat a future expiry as elapsed', async () => {
    seedFile({ shareExpiresAt: new Date(Date.now() + 3_600_000) });

    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.body.data.elements).toEqual([ELEMENT]);
  });

  it('serves the encrypted payload and withholds elements for an encrypted canvas', async () => {
    fakeDb().seed('file', {
      id: 'file-encrypted',
      userId: OWNER_ID,
      name: 'Encrypted canvas',
      content: JSON.stringify({
        elements: [],
        encryptedPayload: { iv: 'aXY=', data: 'Y2lwaGVy' },
        encryptedAt: '2026-01-01T00:00:00.000Z',
      }),
      folderId: null,
      preview: null,
      shareToken: 'encrypted-token',
      sharePermission: 'view',
      shareExpiresAt: null,
    });

    const response = await request(app()).get('/api/share/encrypted-token');

    expect(response.status).toBe(200);
    expect(response.body.data.encryptedPayload).toEqual({ iv: 'aXY=', data: 'Y2lwaGVy' });
    expect(response.body.data.elements).toBeNull();
  });

  it('withholds elements when the stored scene does not validate', async () => {
    seedFile({
      content: JSON.stringify({
        elements: [{ id: 'broken', type: 'not-a-real-type' }],
        encryptedPayload: null,
        encryptedAt: null,
      }),
    });

    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(200);
    expect(response.body.data.elements).toEqual([]);
  });

  it('answers 500 rather than a partial body when the service throws', async () => {
    const boom = vi.spyOn(ShareService, 'resolveShare').mockRejectedValueOnce(new Error('db down'));

    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Failed to load shared file',
      statusCode: 500,
    });
    expect(response.text).not.toContain('db down');
    boom.mockRestore();
  });
});

describe('GET /api/share/:token — the rate limiter on an unauthenticated route', () => {
  it('answers 429 with a usable Retry-After once the caller is over budget', async () => {
    vi.resetModules();
    const fresh = await import('../../routes/share');
    const instance = express();
    instance.use(express.json());
    instance.use('/api/share', fresh.shareRouter);

    let refusal: request.Response | undefined;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const res = await request(instance).get(`/api/share/${TOKEN}`);
      if (res.status === 429) {
        refusal = res;
        break;
      }
    }

    expect(refusal?.status).toBe(429);
    expect(refusal?.body).toEqual({
      error: 'RATE_LIMITED',
      message: 'Too many requests, please try again later.',
      statusCode: 429,
    });
    const retryAfter = Number(refusal?.headers['retry-after']);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
  });

  it('serves a caller who is inside its budget', async () => {
    const response = await request(app()).get(`/api/share/${TOKEN}`);

    expect(response.status).toBe(200);
  });
});
