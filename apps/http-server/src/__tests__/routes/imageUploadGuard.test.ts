import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signToken } from '@dripl/utils/auth';

const { userFind, imageCreate } = vi.hoisted(() => ({
  userFind: vi.fn(async () => ({ tokenVersion: 0 })),
  imageCreate: vi.fn(async () => ({})),
}));

vi.mock('@dripl/db', async () => {
  const { fakeRevocation } = await import('../test-utils/fakeDbModule');
  const db = {
    user: { findUnique: userFind },
    image: { create: imageCreate },
  };
  return { db, ...(await fakeRevocation(db as never)) };
});

let storageDir = '';
let app: express.Express;

const SIGNATURES = {
  png: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  gif: Buffer.from('GIF89a......', 'ascii'),
  webp: Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0x1a, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP', 'ascii'),
  ]),
} as const;

beforeEach(async () => {
  imageCreate.mockResolvedValue({});
  storageDir = await mkdtemp(join(tmpdir(), 'dripl-img-guard-'));
  vi.stubEnv('IMAGE_STORAGE_DIR', storageDir);
  vi.stubEnv('JWT_SECRET', 'image-guard-secret');
  vi.resetModules();
  const { imagesRouter } = await import('../../routes/images');
  app = express();
  app.use('/api/images', imagesRouter);
});

afterEach(async () => {
  await rm(storageDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  userFind.mockResolvedValue({ tokenVersion: 0 });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function auth(): string {
  return `Bearer ${signToken('user-1', 0)}`;
}

async function upload(body: Buffer, contentType: string): Promise<request.Response> {
  return request(app)
    .post('/api/images')
    .set('Authorization', auth())
    .set('Content-Type', contentType)
    .send(body);
}

async function stored(): Promise<string[]> {
  const { readdir: read } = await import('node:fs/promises');
  return read(storageDir);
}

describe('the content-type allowlist is matched on the base type only', () => {
  it('accepts an allowed type carrying a parameter', async () => {
    const response = await upload(SIGNATURES.png, 'image/png; charset=binary');

    expect(response.status).toBe(201);
    expect(response.body.id).toMatch(/\.png$/);
  });

  it('names the stored file after the declared type', async () => {
    for (const [type, bytes] of Object.entries(SIGNATURES)) {
      const response = await upload(bytes, `image/${type === 'jpeg' ? 'jpeg' : type}`);
      expect(response.status, type).toBe(201);
      const extension = type === 'jpeg' ? 'jpg' : type;
      expect(response.body.id, type).toMatch(new RegExp(`\\.${extension}$`));
    }
  });
});

describe('the signature check refuses bytes that are not the declared type', () => {
  it('refuses every pairing of a declared type with another format’s bytes', async () => {
    const contentTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
    const accepted: Array<[string, string]> = [];

    for (const declared of contentTypes) {
      for (const [format, bytes] of Object.entries(SIGNATURES)) {
        const response = await upload(bytes, declared);
        if (response.status === 201) accepted.push([declared, format]);
        else expect(response.status, `${declared} + ${format}`).toBe(400);
      }
    }

    expect(accepted.sort()).toEqual(
      [
        ['image/png', 'png'],
        ['image/jpeg', 'jpeg'],
        ['image/gif', 'gif'],
        ['image/webp', 'webp'],
      ].sort()
    );
  });

  it('refuses a body too short to carry the declared format’s header', async () => {
    for (const [declared, bytes] of [
      ['image/png', SIGNATURES.png.subarray(0, 4)],
      ['image/jpeg', SIGNATURES.jpeg.subarray(0, 2)],
      ['image/gif', SIGNATURES.gif.subarray(0, 4)],
      ['image/webp', SIGNATURES.webp.subarray(0, 8)],
    ] as Array<[string, Buffer]>) {
      const response = await upload(bytes, declared);
      expect(response.status, `${declared} with ${bytes.length} bytes`).toBe(400);
      expect(response.body.error).toBe('INVALID_IMAGE');
    }
  });

  it('refuses an empty body for every allowed type, writing nothing', async () => {
    for (const declared of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      const response = await upload(Buffer.alloc(0), declared);
      expect(response.status, declared).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });

  it('refuses a text body for every allowed type', async () => {
    const text = '<svg onload=alert(1)>';
    for (const declared of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      const response = await upload(Buffer.from(text, 'utf8'), declared);
      expect(response.status, declared).toBe(400);
    }
    expect(await stored()).toEqual([]);
  });
});

describe('the 10 MB ceiling is enforced while streaming', () => {
  it('refuses a body over the ceiling with 413 PAYLOAD_TOO_LARGE', async () => {
    const oversized = Buffer.concat([SIGNATURES.png, Buffer.alloc(10 * 1024 * 1024, 0)]);

    const response = await upload(oversized, 'image/png');

    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Image too large. Maximum size is 10MB.',
      statusCode: 413,
    });
    expect(await stored()).toEqual([]);
  });

  it('stores a body just under the ceiling', async () => {
    const large = Buffer.concat([SIGNATURES.png, Buffer.alloc(9 * 1024 * 1024, 0)]);

    const response = await upload(large, 'image/png');

    expect(response.status).toBe(201);
    expect(response.body.size).toBe(large.length);
  });
});

describe('the signature check runs while streaming, not after', () => {
  it('refuses a large misdeclared body with 400 instead of buffering it to the cap', async () => {
    const garbage = Buffer.alloc(11 * 1024 * 1024, 0);

    const response = await upload(garbage, 'image/png');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_IMAGE',
      message: 'File contents do not match the declared image type',
      statusCode: 400,
    });
    expect(await stored()).toEqual([]);
  });

  it('still refuses an over-large body with an honest header as 413', async () => {
    const oversized = Buffer.concat([SIGNATURES.png, Buffer.alloc(10 * 1024 * 1024, 0)]);

    const response = await upload(oversized, 'image/png');

    expect(response.status).toBe(413);
    expect(response.body.error).toBe('PAYLOAD_TOO_LARGE');
    expect(await stored()).toEqual([]);
  });

  it('still stores a small body with an honest header', async () => {
    const response = await upload(SIGNATURES.png, 'image/png');

    expect(response.status).toBe(201);
    expect(response.body.size).toBe(SIGNATURES.png.length);
    expect(await stored()).toEqual([response.body.id]);
  });
});

describe('the upload URL is derived from the configured API base', () => {
  it('produces a URL under /api/images for either form of the configured base', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test/api');
    const withSuffix = await upload(SIGNATURES.png, 'image/png');
    expect(withSuffix.body.url).toBe(`https://api.example.test/api/images/${withSuffix.body.id}`);

    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test');
    const withoutSuffix = await upload(SIGNATURES.png, 'image/png');
    expect(withoutSuffix.body.url).toBe(
      `https://api.example.test/api/images/${withoutSuffix.body.id}`
    );
  });

  it('does not double the slash for a base with a trailing one', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.example.test/');

    const response = await upload(SIGNATURES.png, 'image/png');

    expect(response.body.url).toBe(`https://api.example.test/api/images/${response.body.id}`);
  });
});
