import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signToken } from '@dripl/utils/auth';
import type { StructuredLogger } from '@dripl/utils/logger';

// `authMiddleware` resolves the token's stored generation through `@dripl/db`,
// and the upload/revocation paths use the image ownership row. Stubbing both
// keeps the routes from depending on a live PostgreSQL. `fakeRevocation`
// supplies the production resolution itself, so this suite is not running its
// own version arithmetic. `vi.hoisted` rather than a plain `vi.fn`, because
// both `vi.mock` factories and the suite's `beforeEach` (which calls
// `vi.restoreAllMocks()`) are hoisted above ordinary top-level bindings. The
// alternative -- re-asserting the resolved value in every `beforeEach` -- is how
// `clearAllMocks` silently turns a version check into a 401 three assertions
// later.
const { userFind, imageCreate, imageFindFirst, imageDeleteMany } = vi.hoisted(() => ({
  userFind: vi.fn(async () => ({ tokenVersion: 0 })),
  imageCreate: vi.fn(async () => ({})),
  imageFindFirst: vi.fn(async (): Promise<{ id: string } | null> => null),
  imageDeleteMany: vi.fn(async () => ({ count: 1 })),
}));

vi.mock('@dripl/db', async () => {
  const { fakeRevocation } = await import('../test-utils/fakeDbModule');
  const db = {
    user: { findUnique: userFind },
    image: {
      create: imageCreate,
      findFirst: imageFindFirst,
      deleteMany: imageDeleteMany,
    },
  };
  return { db, ...(await fakeRevocation(db as never)) };
});

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);

// Signed lazily inside each test, after `JWT_SECRET` is stubbed: a token
// minted at module load would be signed with whatever secret the runner had,
// and every authenticated case would answer 401.
const auth = (): string => `Bearer ${signToken('user-1', 0)}`;

/**
 * The three pre-existing tests below are the route's original contract, kept
 * byte-for-byte: same assertions, same stubs, same `IMAGE_STORAGE_DIR` fixture.
 * They are the regression guard for "the default path still works", and they are
 * only meaningful because the S3 driver was added alongside them rather than
 * in place of them.
 */
describe('image routes — filesystem driver (the default)', () => {
  let storageDir: string;
  let app: express.Application;

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'dripl-images-'));
    vi.stubEnv('IMAGE_STORAGE_DIR', storageDir);
    vi.stubEnv('JWT_SECRET', 'image-route-test-secret');
    vi.resetModules();
    const { imagesRouter } = await import('../../routes/images');
    app = express();
    app.use('/api/images', imagesRouter);
  });

  afterEach(async () => {
    await rm(storageDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    // `restoreAllMocks` also resets the hoisted stubs above, so their defaults
    // are re-asserted here. Without the user stub every authenticated case in
    // this file answers 401; without the image stubs the next upload fails.
    userFind.mockResolvedValue({ tokenVersion: 0 });
    imageCreate.mockReset().mockResolvedValue({});
    imageFindFirst.mockReset().mockResolvedValue(null);
    imageDeleteMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it('serves capability-style image downloads without requiring a session', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);
    const response = await request(app).get('/api/images/abcdef12.png');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('image/png');
    expect(response.headers['access-control-allow-origin']).toBe('*');
  });

  it('rejects traversal-shaped ids instead of reading arbitrary files', async () => {
    const response = await request(app).get('/api/images/..%2Fsecret.png');
    expect(response.status).toBe(400);
  });

  it('requires authentication and validates image signatures on upload', async () => {
    const unauthenticated = await request(app)
      .post('/api/images')
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    expect(unauthenticated.status).toBe(401);

    const invalid = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(Buffer.from('not a png'));
    expect(invalid.status).toBe(400);

    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    expect(uploaded.status).toBe(201);
    expect(uploaded.body.id).toMatch(/^[a-f0-9-]+\.png$/);
  });

  describe('direct browser uploads', () => {
    const appOrigin = 'https://canvas.example.test';
    const csrf = 'upload-test-csrf';

    beforeEach(async () => {
      vi.stubEnv('FRONTEND_URL', appOrigin);
      vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://images.example.test/api/');
      const { createApp } = await import('../../app');
      app = createApp();
    });

    function grantRequest(size: number, contentType = 'image/png') {
      return request(app)
        .post('/api/images/upload-grant')
        .set('Cookie', `dripl-session=${signToken('user-1', 0)}; csrf-token=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ size, contentType });
    }

    function sendBytes(credential: string, bytes = PNG_BYTES, contentType = 'image/png') {
      return request(app)
        .post('/api/images/upload')
        .set('Origin', appOrigin)
        .set('Authorization', credential)
        .set('Content-Type', contentType)
        .send(bytes);
    }

    it('uses the grant and CORS to upload a file larger than the app JSON parser limit', async () => {
      const body = Buffer.concat([PNG_BYTES, Buffer.alloc(6 * 1024 * 1024)]);
      const preflight = await request(app)
        .options('/api/images/upload')
        .set('Origin', appOrigin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');
      expect(preflight.status).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe(appOrigin);
      expect(preflight.headers['access-control-allow-headers']).toContain('Authorization');

      const issued = await grantRequest(body.length);
      expect(issued.status).toBe(200);
      expect(issued.headers['cache-control']).toBe('no-store');
      const uploaded = await sendBytes(`Bearer ${issued.body.grant}`, body);
      expect(uploaded.status).toBe(201);
      expect(uploaded.headers['access-control-allow-origin']).toBe(appOrigin);
      expect(uploaded.body).toEqual({
        size: body.length,
        id: expect.stringMatching(/\.png$/),
        url: `https://images.example.test/api/images/${uploaded.body.id}`,
      });
      expect(imageCreate).toHaveBeenCalledWith({
        data: { id: uploaded.body.id, userId: 'user-1' },
      });
      const retrieved = await request(app).get(`/api/images/${uploaded.body.id}`);
      expect(retrieved.status).toBe(200);
      expect(Buffer.compare(retrieved.body, body)).toBe(0);
    });

    it('requires session and CSRF for a grant and never accepts a grant as a session', async () => {
      const missingCsrf = await request(app)
        .post('/api/images/upload-grant')
        .set('Authorization', auth())
        .send({ size: PNG_BYTES.length, contentType: 'image/png' });
      expect(missingCsrf.body.error).toBe('CSRF_TOKEN_MISSING');
      const noSession = await request(app)
        .post('/api/images/upload-grant')
        .set('Cookie', `csrf-token=${csrf}`)
        .set('x-csrf-token', csrf)
        .send({ size: PNG_BYTES.length, contentType: 'image/png' });
      expect(noSession.status).toBe(401);

      const sessionUpload = await sendBytes(auth());
      expect(sessionUpload.body.error).toBe('INVALID_UPLOAD_GRANT');
      const issued = await grantRequest(PNG_BYTES.length);
      const me = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${issued.body.grant}`);
      expect(me.status).toBe(401);
      expect(imageCreate).not.toHaveBeenCalled();
    });

    it('rejects an untrusted origin and a file outside the authorized type or size', async () => {
      const issued = await grantRequest(PNG_BYTES.length);
      const credential = `Bearer ${issued.body.grant}`;
      const noOrigin = await request(app)
        .post('/api/images/upload')
        .set('Authorization', credential)
        .set('Content-Type', 'image/png')
        .send(PNG_BYTES);
      expect(noOrigin.body.error).toBe('FORBIDDEN_ORIGIN');
      const foreignOrigin = await sendBytes(credential).set('Origin', 'https://other.example.test');
      expect(foreignOrigin.ok).toBe(false);
      expect(foreignOrigin.headers['access-control-allow-origin']).toBeUndefined();
      expect((await sendBytes(credential, PNG_BYTES, 'image/gif')).body.error).toBe(
        'IMAGE_TYPE_MISMATCH'
      );
      expect((await sendBytes(credential, PNG_BYTES.subarray(0, 9))).body.error).toBe(
        'IMAGE_SIZE_MISMATCH'
      );
      expect((await sendBytes(credential, Buffer.alloc(PNG_BYTES.length))).body.error).toBe(
        'INVALID_IMAGE'
      );
      expect((await grantRequest(10 * 1024 * 1024 + 1)).status).toBe(413);
      expect((await grantRequest(PNG_BYTES.length, 'image/svg+xml')).body.error).toBe(
        'INVALID_CONTENT_TYPE'
      );
      expect(imageCreate).not.toHaveBeenCalled();
    });

    it('rejects an expired grant', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 61_000);
      const issued = await grantRequest(PNG_BYTES.length);
      clock.mockRestore();
      expect(issued.status).toBe(200);
      expect((await sendBytes(`Bearer ${issued.body.grant}`)).body.error).toBe(
        'INVALID_UPLOAD_GRANT'
      );
      expect(imageCreate).not.toHaveBeenCalled();
    });
  });

  it('returns 404 with the same body for a missing image', async () => {
    const response = await request(app).get('/api/images/abcdef12.png');
    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'Image not found',
      statusCode: 404,
    });
  });

  it('returns 400 with the same body for an invalid id', async () => {
    const response = await request(app).get('/api/images/not-an-id.txt');
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'INVALID_IMAGE_ID',
      message: 'Invalid image id',
      statusCode: 400,
    });
  });

  it('returns 400 for a disallowed content type without writing anything', async () => {
    const response = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/svg+xml')
      .send(PNG_BYTES);

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_CONTENT_TYPE');
    expect(existsSync(storageDir) ? await readdir(storageDir) : []).toEqual([]);
  });

  it('sends the exact bytes, length and headers it always sent', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);
    const response = await request(app).get('/api/images/abcdef12.png');

    expect(response.status).toBe(200);
    expect(Buffer.from(response.body)).toEqual(PNG_BYTES);
    expect(response.headers['content-length']).toBe(String(PNG_BYTES.length));
    expect(response.headers['cache-control']).toBe('public, max-age=60, must-revalidate');
    expect(response.headers.etag).toBe('"abcdef12.png"');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('answers a matching If-None-Match with 304 and no body', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);

    const first = await request(app).get('/api/images/abcdef12.png');
    const revalidated = await request(app)
      .get('/api/images/abcdef12.png')
      .set('If-None-Match', first.headers.etag as string);

    expect(first.status).toBe(200);
    expect(revalidated.status).toBe(304);
    expect(revalidated.text).toBe('');
    expect(revalidated.headers['cache-control']).toBe('public, max-age=60, must-revalidate');
    expect(revalidated.headers.etag).toBe('"abcdef12.png"');
  });

  it('serves the body again when the cached validator is stale', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);

    const response = await request(app)
      .get('/api/images/abcdef12.png')
      .set('If-None-Match', '"some-other-image.png"');

    expect(response.status).toBe(200);
    expect(Buffer.from(response.body)).toEqual(PNG_BYTES);
  });

  it('does not create the storage directory until an image is written', async () => {
    // `mkdtemp` already created the parent, so assert on a directory the store
    // is pointed at rather than on the fixture itself.
    const unwritten = join(storageDir, 'images');
    vi.stubEnv('IMAGE_STORAGE_DIR', unwritten);

    await request(app).get('/api/images/abcdef12.png');
    expect(existsSync(unwritten)).toBe(false);

    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(uploaded.status).toBe(201);
    expect(await readdir(unwritten)).toEqual([uploaded.body.id]);
  });

  it('round-trips an upload through a download', async () => {
    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    const downloaded = await request(app).get(`/api/images/${uploaded.body.id}`);

    expect(downloaded.status).toBe(200);
    expect(Buffer.from(downloaded.body)).toEqual(PNG_BYTES);
    expect(downloaded.body.length).toBe(uploaded.body.size);
  });

  it('returns the same response shape, including the URL form, as before', async () => {
    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(Object.keys(uploaded.body).sort()).toEqual(['id', 'size', 'url']);
    expect(uploaded.body.url).toMatch(/^http:\/\/localhost:3002\/api\/images\/[a-f0-9-]+\.png$/);
  });

  it('records the uploading user as the owner', async () => {
    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(uploaded.status).toBe(201);
    expect(imageCreate).toHaveBeenCalledWith({
      data: { id: uploaded.body.id, userId: 'user-1' },
    });
  });

  it('removes the stored object when the ownership row cannot be written', async () => {
    imageCreate.mockRejectedValueOnce(new Error('database unavailable'));

    const response = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(response.status).toBe(500);
    // The put succeeded, so only the compensating delete can explain the empty
    // directory. Without it the bytes would be public and unrevokable.
    expect(await readdir(storageDir)).toEqual([]);
  });

  it('lets the owner revoke an uploaded image', async () => {
    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    imageFindFirst.mockResolvedValue({ id: uploaded.body.id });

    const revoked = await request(app)
      .delete(`/api/images/${uploaded.body.id}`)
      .set('Authorization', auth());

    expect(revoked.status).toBe(204);
    expect(revoked.text).toBe('');
    expect(imageFindFirst).toHaveBeenCalledWith({
      where: { id: uploaded.body.id, userId: 'user-1' },
      select: { id: true },
    });
    expect(imageDeleteMany).toHaveBeenCalledWith({
      where: { id: uploaded.body.id, userId: 'user-1' },
    });

    const downloaded = await request(app).get(`/api/images/${uploaded.body.id}`);
    expect(downloaded.status).toBe(404);
  });

  it('requires authentication to revoke and leaves the bytes untouched', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);

    const response = await request(app).delete('/api/images/abcdef12.png');

    expect(response.status).toBe(401);
    expect(existsSync(join(storageDir, 'abcdef12.png'))).toBe(true);
    expect(imageFindFirst).not.toHaveBeenCalled();
  });

  it('returns one 404 for another owner and for a legacy image with no row', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);
    imageFindFirst.mockResolvedValue(null);

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'Image not found',
      statusCode: 404,
    });
    expect(existsSync(join(storageDir, 'abcdef12.png'))).toBe(true);
    expect(imageDeleteMany).not.toHaveBeenCalled();
  });

  it('rejects an invalid id before looking up ownership', async () => {
    const response = await request(app)
      .delete('/api/images/not-an-id.txt')
      .set('Authorization', auth());

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_IMAGE_ID');
    expect(imageFindFirst).not.toHaveBeenCalled();
  });

  it('treats a concurrent second revoke as success', async () => {
    await writeFile(join(storageDir, 'abcdef12.png'), PNG_BYTES);
    imageFindFirst.mockResolvedValue({ id: 'abcdef12.png' });
    imageDeleteMany.mockResolvedValue({ count: 0 });

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(204);
    expect(existsSync(join(storageDir, 'abcdef12.png'))).toBe(false);
  });

  it('keeps the ownership row when storage deletion fails', async () => {
    // A directory at the object path makes `unlink` fail with EISDIR, which the
    // filesystem driver reports as an `ImageStoreError`.
    await mkdir(join(storageDir, 'abcdef12.png'));
    imageFindFirst.mockResolvedValue({ id: 'abcdef12.png' });

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to delete image');
    // The row stays so the owner can retry once the store recovers.
    expect(imageDeleteMany).not.toHaveBeenCalled();
  });
});

/**
 * The same route against the S3 driver, with `globalThis.fetch` replaced by a
 * recorder. Nothing about the HTTP surface changes; only where the bytes went.
 */
describe('image routes — S3 driver', () => {
  const ACCESS_KEY = 'AKIAIOSFODNN7EXAMPLE';
  const SECRET = 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY';

  let storageDir: string;
  let app: express.Express;
  let logger: StructuredLogger;
  let requests: Array<{ url: string; init: { method: string; headers: Record<string, string> } }>;
  let responses: Array<{ status: number; body?: Buffer } | Error>;

  const fetchStub = vi.fn(
    (url: string, init: { method: string; headers: Record<string, string> }) => {
      requests.push({ url, init });
      const next = responses.shift();
      const step: { status: number; body?: Buffer } | Error | undefined =
        next ?? new Error(`unexpected request: ${init.method} ${url}`);
      if (step instanceof Error) return Promise.reject(step);
      const bytes = Uint8Array.from(step.body ?? Buffer.alloc(0));
      return Promise.resolve({
        status: step.status,
        arrayBuffer: () => Promise.resolve(bytes.buffer),
      });
    }
  );

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'dripl-images-s3-'));
    requests = [];
    responses = [];
    vi.stubEnv('JWT_SECRET', 'image-route-test-secret');
    vi.stubEnv('IMAGE_STORAGE_DIR', storageDir);
    vi.stubEnv('IMAGE_S3_BUCKET', 'dripl-images');
    vi.stubEnv('IMAGE_S3_REGION', 'eu-west-1');
    vi.stubEnv('IMAGE_S3_ENDPOINT', 'https://s3.eu-west-1.amazonaws.com');
    vi.stubEnv('IMAGE_S3_ACCESS_KEY_ID', ACCESS_KEY);
    vi.stubEnv('IMAGE_S3_SECRET_ACCESS_KEY', SECRET);
    vi.stubGlobal('fetch', fetchStub);
    vi.resetModules();
    // The logger must come from the SAME fresh module registry the route will
    // load, otherwise the spy sits on a different instance than the one that
    // writes the line under test.
    ({ logger } = await import('../../logger'));
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    vi.spyOn(logger, 'info').mockImplementation(() => {});
    const { imagesRouter } = await import('../../routes/images');
    app = express();
    app.use('/api/images', imagesRouter);
  });

  afterEach(async () => {
    await rm(storageDir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    // Same reason as the filesystem suite: `restoreAllMocks` resets the hoisted
    // stubs the revocation and ownership paths read through.
    userFind.mockResolvedValue({ tokenVersion: 0 });
    imageCreate.mockReset().mockResolvedValue({});
    imageFindFirst.mockReset().mockResolvedValue(null);
    imageDeleteMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it('uploads to the bucket and returns the identical response body', async () => {
    responses.push({ status: 200 });

    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(uploaded.status).toBe(201);
    expect(Object.keys(uploaded.body).sort()).toEqual(['id', 'size', 'url']);
    expect(uploaded.body.id).toMatch(/^[a-f0-9-]+\.png$/);
    expect(uploaded.body.url).toMatch(/\/api\/images\/[a-f0-9-]+\.png$/);

    // The image went to the bucket, and to nothing else.
    expect(requests).toHaveLength(1);
    expect(requests[0]!.init.method).toBe('PUT');
    expect(requests[0]!.url).toBe(
      `https://s3.eu-west-1.amazonaws.com/dripl-images/${uploaded.body.id}`
    );
    expect(await readdir(storageDir)).toEqual([]);
  });

  it('downloads from the bucket and serves the same headers', async () => {
    responses.push({ status: 200, body: PNG_BYTES });

    const response = await request(app).get('/api/images/abcdef12.png');

    expect(response.status).toBe(200);
    expect(Buffer.from(response.body)).toEqual(PNG_BYTES);
    expect(response.headers['content-type']).toContain('image/png');
    expect(response.headers['content-length']).toBe(String(PNG_BYTES.length));
    expect(response.headers['cache-control']).toBe('public, max-age=60, must-revalidate');
    expect(response.headers.etag).toBe('"abcdef12.png"');
    expect(response.headers['access-control-allow-origin']).toBe('*');
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(requests[0]!.init.method).toBe('GET');
  });

  it('revalidates a bucket download without re-sending bytes to the client', async () => {
    responses.push({ status: 200, body: PNG_BYTES }, { status: 200, body: PNG_BYTES });

    const first = await request(app).get('/api/images/abcdef12.png');
    const revalidated = await request(app)
      .get('/api/images/abcdef12.png')
      .set('If-None-Match', first.headers.etag as string);

    expect(revalidated.status).toBe(304);
    expect(revalidated.text).toBe('');
    // The origin still reads the object to know it exists; the saving is the
    // response body, not the storage round trip. A 304 must never be guessed
    // from the id alone after the owner has revoked the object.
    expect(requests).toHaveLength(2);
    expect(requests[1]!.init.method).toBe('GET');
  });

  it('maps a bucket 404 to the same 404 body as an empty directory', async () => {
    responses.push({ status: 404 });

    const response = await request(app).get('/api/images/abcdef12.png');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'Image not found',
      statusCode: 404,
    });
  });

  it('revokes an owned image through the bucket', async () => {
    imageFindFirst.mockResolvedValue({ id: 'abcdef12.png' });
    responses.push({ status: 204 });

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(204);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.init.method).toBe('DELETE');
    expect(requests[0]!.url).toBe('https://s3.eu-west-1.amazonaws.com/dripl-images/abcdef12.png');
    expect(imageDeleteMany).toHaveBeenCalledWith({
      where: { id: 'abcdef12.png', userId: 'user-1' },
    });
  });

  it('treats an already-absent bucket object as a successful revoke', async () => {
    imageFindFirst.mockResolvedValue({ id: 'abcdef12.png' });
    responses.push({ status: 404 });

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(204);
    expect(requests[0]!.init.method).toBe('DELETE');
  });

  it('keeps the row when the bucket refuses the delete', async () => {
    imageFindFirst.mockResolvedValue({ id: 'abcdef12.png' });
    responses.push({ status: 500 });

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(500);
    expect(response.body.message).toBe('Failed to delete image');
    expect(imageDeleteMany).not.toHaveBeenCalled();
  });

  it('does not touch the bucket when the caller does not own the id', async () => {
    imageFindFirst.mockResolvedValue(null);

    const response = await request(app)
      .delete('/api/images/abcdef12.png')
      .set('Authorization', auth());

    expect(response.status).toBe(404);
    expect(requests).toHaveLength(0);
    expect(imageDeleteMany).not.toHaveBeenCalled();
  });

  it('maps an unreachable bucket to 500 and does not fall back to local disk', async () => {
    responses.push(new TypeError('fetch failed'));

    const response = await request(app).get('/api/images/abcdef12.png');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Failed to read image',
      statusCode: 500,
    });
    // One attempt at the bucket, zero reads of the local directory. A silent
    // fallback would answer 200 or 404 from local disk here and leave the
    // operator with two sources of truth and no error.
    expect(requests).toHaveLength(1);
  });

  it('maps an unreachable bucket on upload to the same 500 body', async () => {
    responses.push(new TypeError('fetch failed'));

    const response = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Failed to save image',
      statusCode: 500,
    });
    expect(await readdir(storageDir)).toEqual([]);
  });

  it('warns with a typed storage failure that names no credential', async () => {
    responses.push(new TypeError('fetch failed'));
    const warn = vi.mocked(logger.warn);

    await request(app).get('/api/images/abcdef12.png');

    const storageFailure = warn.mock.calls.find(
      call => (call[0] as { event?: string }).event === 'image_store_failure'
    );
    expect(storageFailure).toBeDefined();
    // Serializing the whole call, not just the record: an interpolated secret
    // in the message argument would be caught here too.
    const record = JSON.stringify(storageFailure);
    expect(record).toContain('unreachable');
    expect(record).not.toContain(SECRET);
    expect(record).not.toContain(ACCESS_KEY);
  });

  it('still rejects a traversal-shaped id before any bucket request', async () => {
    const response = await request(app).get('/api/images/..%2Fsecret.png');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_IMAGE_ID');
    expect(requests).toHaveLength(0);
  });

  it('still rejects a disallowed content type before any bucket request', async () => {
    const response = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/svg+xml')
      .send(PNG_BYTES);

    expect(response.status).toBe(400);
    expect(requests).toHaveLength(0);
  });

  it('still rejects a body whose bytes do not match its declared type', async () => {
    const response = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<svg onload=alert(1)>'));

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('INVALID_IMAGE');
    expect(requests).toHaveLength(0);
  });

  it('still requires authentication to upload', async () => {
    const response = await request(app)
      .post('/api/images')
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);

    expect(response.status).toBe(401);
    expect(requests).toHaveLength(0);
  });

  it('signs every bucket request, so the URL never carries a credential', async () => {
    responses.push({ status: 200 }, { status: 200, body: PNG_BYTES });

    const uploaded = await request(app)
      .post('/api/images')
      .set('Authorization', auth())
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    await request(app).get(`/api/images/${uploaded.body.id}`);

    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.url).not.toContain(SECRET);
      expect(request.url).not.toContain(ACCESS_KEY);
      expect(request.init.headers.authorization).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/eu-west-1\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/
      );
    }
  });
});
