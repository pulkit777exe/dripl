import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@dripl/db', () => ({
  db: {
    file: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

import { db, type Prisma } from '@dripl/db';
import { ShareService } from '../../services/shareService';

const mockFindFirst = vi.mocked(db.file.findFirst);
const mockUpdateMany = vi.mocked(db.file.updateMany);

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateMany.mockResolvedValue({ count: 1 });
});

describe('ShareService.upsertShareToken', () => {
  const USER_ID = 'user-1';
  const FILE_ID = 'file-1';
  const UPDATED_AT = new Date('2026-01-01T00:00:00.000Z');
  const EXPIRES_AT = new Date(Date.now() + 24 * 60 * 60 * 1000);

  type UpsertShareFileRow = Prisma.FileGetPayload<{
    select: {
      id: true;
      userId: true;
      shareToken: true;
      sharePermission: true;
      shareExpiresAt: true;
      updatedAt: true;
    };
  }>;

  const fileMock = (overrides: Partial<UpsertShareFileRow> = {}): UpsertShareFileRow => ({
    id: FILE_ID,
    userId: USER_ID,
    shareToken: null,
    sharePermission: null,
    shareExpiresAt: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  });

  const givenFile = (row: UpsertShareFileRow | null): void => {
    mockFindFirst.mockResolvedValue(row as Awaited<ReturnType<typeof db.file.findFirst>>);
  };

  it('returns not_found when the file does not exist', async () => {
    givenFile(null);
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);
    expect(result).toEqual({ kind: 'not_found' });
  });

  it('returns forbidden when the user does not own the file', async () => {
    givenFile(fileMock({ userId: 'someone-else' }));
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);
    expect(result).toEqual({ kind: 'forbidden' });
  });

  it('generates a new token when the file has none', async () => {
    givenFile(fileMock({ shareToken: null }));
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'edit', EXPIRES_AT);
    expect(result?.kind).toBe('ok');
    if (result?.kind !== 'ok') throw new Error('expected ok');
    expect(result.token).not.toBeNull();
    expect(result.token!.length).toBeGreaterThanOrEqual(24);
    expect(result.token!).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(result.expiresAt).toEqual(EXPIRES_AT);
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: expect.objectContaining({ shareExpiresAt: EXPIRES_AT }),
      })
    );
  });

  it('reuses an existing share token and keeps a longer expiry', async () => {
    const laterExpiry = new Date(EXPIRES_AT.getTime() + 60 * 60 * 1000);
    givenFile(
      fileMock({
        shareToken: 'existing-token-abc',
        sharePermission: 'view',
        shareExpiresAt: laterExpiry,
      })
    );

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);

    expect(result).toEqual({
      kind: 'ok',
      token: 'existing-token-abc',
      expiresAt: laterExpiry,
    });
    expect(mockUpdateMany).not.toHaveBeenCalled();
  });

  it('bounds a legacy token with no expiry without rotating it', async () => {
    givenFile(
      fileMock({
        shareToken: 'legacy-token',
        sharePermission: 'view',
        shareExpiresAt: null,
      })
    );

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);

    expect(result).toEqual({ kind: 'ok', token: 'legacy-token', expiresAt: EXPIRES_AT });
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: { shareExpiresAt: EXPIRES_AT },
      })
    );
  });

  it('extends a shorter expiry when the owner re-shares', async () => {
    const shorterExpiry = new Date(Date.now() + 60 * 60 * 1000);
    givenFile(
      fileMock({
        shareToken: 'short-lived',
        sharePermission: 'view',
        shareExpiresAt: shorterExpiry,
      })
    );

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);

    expect(result).toEqual({ kind: 'ok', token: 'short-lived', expiresAt: EXPIRES_AT });
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: { shareExpiresAt: EXPIRES_AT },
      })
    );
  });

  it('rotates an expired token instead of reusing it', async () => {
    givenFile(
      fileMock({
        shareToken: 'expired-token',
        sharePermission: 'view',
        shareExpiresAt: new Date(Date.now() - 1_000),
      })
    );
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') throw new Error('expected ok');
    expect(result.token).not.toBe('expired-token');
    expect(result.expiresAt).toEqual(EXPIRES_AT);
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: expect.objectContaining({ shareExpiresAt: EXPIRES_AT }),
      })
    );
  });

  it('rotates the token when the permission changes', async () => {
    givenFile(fileMock({ shareToken: 'old-view-token', sharePermission: 'view' }));
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'edit', EXPIRES_AT);

    expect(result).toEqual({ kind: 'ok', token: expect.any(String), expiresAt: EXPIRES_AT });
    if (result?.kind !== 'ok') throw new Error('expected ok');
    expect(result.token).not.toBe('old-view-token');
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: expect.objectContaining({
          sharePermission: 'edit',
          shareToken: result.token,
          shareExpiresAt: EXPIRES_AT,
        }),
      })
    );
  });

  it('clears the share token when called with a null permission', async () => {
    givenFile(fileMock({ shareToken: 'old-token', sharePermission: 'edit' }));
    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, null, EXPIRES_AT);

    expect(result).toEqual({ kind: 'ok', token: null, expiresAt: null });
    expect(mockUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: FILE_ID, userId: USER_ID, updatedAt: UPDATED_AT }),
        data: expect.objectContaining({
          sharePermission: null,
          shareToken: null,
        }),
      })
    );
  });

  it('reports not_found when the rotate fence loses the race', async () => {
    givenFile(fileMock({ shareToken: 'old-view-token', sharePermission: 'view' }));
    mockUpdateMany.mockResolvedValue({ count: 0 });

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'edit', EXPIRES_AT);

    expect(result).toEqual({ kind: 'not_found' });
  });

  it('reports not_found when the revoke fence loses the race', async () => {
    givenFile(fileMock({ shareToken: 'old-token', sharePermission: 'edit' }));
    mockUpdateMany.mockResolvedValue({ count: 0 });

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, null, EXPIRES_AT);

    expect(result).toEqual({ kind: 'not_found' });
  });

  it('reports not_found when the expiry-refresh fence loses the race', async () => {
    givenFile(
      fileMock({ shareToken: 'legacy-token', sharePermission: 'view', shareExpiresAt: null })
    );
    mockUpdateMany.mockResolvedValue({ count: 0 });

    const result = await ShareService.upsertShareToken(FILE_ID, USER_ID, 'view', EXPIRES_AT);

    expect(result).toEqual({ kind: 'not_found' });
  });
});
