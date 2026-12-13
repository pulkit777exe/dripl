
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@dripl/db', async () => {
  const { fakeDbModule } = await import('../test-utils/fakeDbModule');
  return fakeDbModule();
});

import { db } from '@dripl/db';
import { filesRouter } from '../../routes/files';
import {
  buildApp,
  del,
  get,
  malformedCredentials,
  OWNER_ID,
  OUTSIDER_ID,
  patch,
  post,
  raw,
  seedSessionUser,
} from '../test-utils/authenticatedRequest';
import { fakeDb, resetFakeDb } from '../test-utils/fakePrisma';

const app = buildApp([{ path: '/api/files', router: filesRouter }]);
const unguardedApp = buildApp([{ path: '/api/files', router: filesRouter }], {
  csrf: false,
  auth: false,
});

const OWNER_FILE = 'file-owner-1';
const OUTSIDER_FILE = 'file-outsider-1';
const OWNER_FOLDER = 'folder-owner-1';
const OUTSIDER_FOLDER = 'folder-outsider-1';

const OWNER_TOKEN = 'owner-share-token';
const STORED_CONTENT = JSON.stringify([
  { id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 },
]);

function seedTwoUsers(): void {
  resetFakeDb();
  seedSessionUser(OWNER_ID);
  seedSessionUser(OUTSIDER_ID);
  fakeDb().seed('file', {
    id: OWNER_FILE,
    userId: OWNER_ID,
    name: 'Owner canvas',
    content: STORED_CONTENT,
    folderId: OWNER_FOLDER,
    preview: null,
    shareToken: OWNER_TOKEN,
    sharePermission: 'view',
    shareExpiresAt: null,
  });
  fakeDb().seed('file', {
    id: OUTSIDER_FILE,
    userId: OUTSIDER_ID,
    name: 'Outsider canvas',
    content: '[]',
    folderId: OUTSIDER_FOLDER,
    preview: null,
    shareToken: null,
    sharePermission: null,
    shareExpiresAt: null,
  });
  fakeDb().seed('folder', {
    id: OWNER_FOLDER,
    userId: OWNER_ID,
    name: 'Owner folder',
    parentId: null,
  });
  fakeDb().seed('folder', {
    id: OUTSIDER_FOLDER,
    userId: OUTSIDER_ID,
    name: 'Outsider folder',
    parentId: null,
  });
}

function rowOf(table: string, id: string): Record<string, unknown> | undefined {
  return fakeDb()
    .rows(table)
    .find(row => row.id === id);
}

describe('files authorisation — outsider against owner resources', () => {
  beforeEach(seedTwoUsers);

  it('GET /api/files/:id — outsider cannot read the owner file', async () => {
    const response = await get(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'File not found',
      statusCode: 404,
    });
    expect(JSON.stringify(response.body)).not.toContain('el-1');
    expect(JSON.stringify(response.body)).not.toContain('Owner canvas');
  });

  it('GET /api/files — a list request never reaches another principal rows', async () => {
    const response = await get(app, '/api/files', OUTSIDER_ID);

    expect(response.status).toBe(200);
    expect(response.body.data.files.map((file: { id: string }) => file.id)).toEqual([OUTSIDER_FILE]);
    expect(response.body.data.total).toBe(1);
  });

  it('GET /api/files?folderId=<owner folder> — the outsider folder filter leaks nothing', async () => {
    const response = await get(
      app,
      `/api/files?folderId=${encodeURIComponent(OWNER_FOLDER)}`,
      OUTSIDER_ID
    );

    expect(response.status).toBe(200);
    expect(response.body.data.files).toEqual([]);
    expect(response.body.data.total).toBe(0);
  });

  it('PATCH /api/files/:id — outsider cannot rename the owner file', async () => {
    const response = await patch(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID, {
      name: 'hijacked',
    });

    expect(response.status).toBe(404);
    expect(rowOf('file', OWNER_FILE)?.name).toBe('Owner canvas');
  });

  it('PATCH /api/files/:id — outsider cannot overwrite the owner scene', async () => {
    const response = await patch(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID, {
      content: [{ id: 'evil', type: 'rectangle', x: 0, y: 0, width: 1, height: 1 }],
    });

    expect(response.status).toBe(404);
    expect(String(rowOf('file', OWNER_FILE)?.content)).toBe(STORED_CONTENT);
  });

  it('DELETE /api/files/:id — outsider cannot delete the owner file', async () => {
    const response = await del(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID);

    expect(response.status).toBe(404);
    expect(rowOf('file', OWNER_FILE)).toBeDefined();
  });

  it('POST /api/files/:id/share — outsider cannot share the owner file', async () => {
    const response = await post(app, `/api/files/${OWNER_FILE}/share`, OUTSIDER_ID, {
      permission: 'view',
    });

    expect(response.status).toBe(404);
    expect(rowOf('file', OWNER_FILE)?.shareToken).toBe(OWNER_TOKEN);
    expect(rowOf('file', OWNER_FILE)?.sharePermission).toBe('view');
  });

  it('DELETE /api/files/:id/share — outsider cannot revoke the owner share link', async () => {
    const response = await del(app, `/api/files/${OWNER_FILE}/share`, OUTSIDER_ID);

    expect(response.status).toBe(404);
    expect(rowOf('file', OWNER_FILE)?.shareToken).toBe(OWNER_TOKEN);
  });

  it('POST /api/files — outsider cannot create a file inside the owner folder', async () => {
    const response = await post(app, '/api/files', OUTSIDER_ID, {
      name: 'planted',
      folderId: OWNER_FOLDER,
    });

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      error: 'NOT_FOUND',
      message: 'Folder not found',
      statusCode: 404,
    });
    expect(
      fakeDb()
        .rows('file')
        .some(row => row.name === 'planted')
    ).toBe(false);
  });

  it('PATCH /api/files/:id — the owner cannot move their file into the outsider folder', async () => {
    const response = await patch(app, `/api/files/${OWNER_FILE}`, OWNER_ID, {
      folderId: OUTSIDER_FOLDER,
    });

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Folder not found');
    expect(rowOf('file', OWNER_FILE)?.folderId).toBe(OWNER_FOLDER);
  });

  it('POST /api/files — the owner can create inside their own folder', async () => {
    const response = await post(app, '/api/files', OWNER_ID, {
      name: 'legitimate',
      folderId: OWNER_FOLDER,
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      data: {
        id: expect.any(String),
        name: 'legitimate',
      },
    });
    expect(rowOf('file', response.body.data.id)?.userId).toBe(OWNER_ID);
    expect(rowOf('file', response.body.data.id)?.folderId).toBe(OWNER_FOLDER);
  });
});

describe('files authorisation — the query itself is scoped', () => {
  beforeEach(seedTwoUsers);

  it('scopes every per-file lookup to the caller, not just the row it returns', async () => {
    const findFirst = vi.spyOn(db.file, 'findFirst');

    await get(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: OWNER_FILE, userId: OUTSIDER_ID } })
    );
    findFirst.mockRestore();
  });

  it('scopes the list query to the caller', async () => {
    const findMany = vi.spyOn(db.file, 'findMany');

    await get(app, '/api/files', OUTSIDER_ID);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ userId: OUTSIDER_ID }) })
    );
    findMany.mockRestore();
  });

  it('scopes the folder ownership probe to the caller', async () => {
    const findFolder = vi.spyOn(db.folder, 'findFirst');

    await post(app, '/api/files', OUTSIDER_ID, { name: 'x', folderId: OWNER_FOLDER });

    expect(findFolder).toHaveBeenCalledWith({
      where: { id: OWNER_FOLDER, userId: OUTSIDER_ID },
      select: { id: true },
    });
    findFolder.mockRestore();
  });
});

describe('files authorisation — credential rejection', () => {
  beforeEach(seedTwoUsers);

  for (const credentials of malformedCredentials()) {
    it(`rejects ${credentials.label} on GET /api/files/:id`, async () => {
      const response = await raw('get', app, `/api/files/${OWNER_FILE}`, credentials);

      expect(response.status).toBe(401);
      expect(response.body.error).toBe('UNAUTHORIZED');
    });
  }

  it('rejects an unsigned token on a mutation', async () => {
    const response = await raw('delete', app, `/api/files/${OWNER_FILE}`, {
      header: 'Bearer aaa.bbb.ccc',
    });

    expect(response.status).toBe(401);
    expect(rowOf('file', OWNER_FILE)).toBeDefined();
  });

  it('the route carries its own guard, independent of the mount', async () => {
    const response = await get(unguardedApp, `/api/files/${OWNER_FILE}`);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'UNAUTHORIZED',
      message: 'Authentication required',
      statusCode: 401,
    });
  });

  it('a valid token for the wrong resource answers 404, never 200 or 403', async () => {
    const asOutsider = await get(app, `/api/files/${OWNER_FILE}`, OUTSIDER_ID);
    const asOwner = await get(app, `/api/files/${OWNER_FILE}`, OWNER_ID);
    const missing = await get(app, '/api/files/file-does-not-exist', OUTSIDER_ID);

    expect(asOwner.status).toBe(200);
    expect(asOutsider.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(asOutsider.body).toEqual(missing.body);
  });
});
