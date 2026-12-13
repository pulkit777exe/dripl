import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FolderService, MAX_FOLDER_DEPTH } from '../../services/folderService';
import { db } from '@dripl/db';

vi.mock('@dripl/db', () => ({
  db: {
    file: {
      deleteMany: vi.fn(),
    },
    folder: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const folder = (id: string, parentId: string | null = null) => ({ id, parentId });

describe('FolderService', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('assertParentFolder', () => {
    it('returns true when no parent is required', async () => {
      expect(await FolderService.assertParentFolder('u', null)).toBe(true);
      expect(await FolderService.assertParentFolder('u', undefined)).toBe(true);
      expect(db.folder.findFirst).not.toHaveBeenCalled();
    });

    it('returns true when the parent belongs to the user', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue({ id: 'p' } as never);
      expect(await FolderService.assertParentFolder('u', 'p')).toBe(true);
    });

    it('returns false when the parent is missing or owned by someone else', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue(null);
      expect(await FolderService.assertParentFolder('u', 'p')).toBe(false);
    });
  });

  describe('wouldCreateFolderCycle', () => {
    it('returns true when the parent is the folder itself', async () => {
      expect(await FolderService.wouldCreateFolderCycle('u', 'a', 'a')).toBe(true);
      expect(db.folder.findFirst).not.toHaveBeenCalled();
    });

    it('returns true when an ancestor chain leads back to the folder', async () => {
      vi.mocked(db.folder.findFirst).mockImplementation((async (args: unknown) => {
        const id = (args as { where: { id: string } }).where.id;
        if (id === 'parent') return folder('parent', 'a') as never;
        return null;
      }) as never);
      expect(await FolderService.wouldCreateFolderCycle('u', 'a', 'parent')).toBe(true);
    });

    it('returns false for an unrelated parent chain', async () => {
      vi.mocked(db.folder.findFirst).mockImplementation((async (args: unknown) => {
        const id = (args as { where: { id: string } }).where.id;
        if (id === 'parent') return folder('parent', null) as never;
        return null;
      }) as never);
      expect(await FolderService.wouldCreateFolderCycle('u', 'a', 'parent')).toBe(false);
    });

    it('returns false when the parent does not exist', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue(null);
      expect(await FolderService.wouldCreateFolderCycle('u', 'a', 'ghost')).toBe(false);
    });
  });

  describe('createFolder', () => {
    it('returns parent_not_found without creating', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue(null);
      const result = await FolderService.createFolder({ userId: 'u', name: 'n', parentId: 'p' });
      expect(result).toEqual({ kind: 'parent_not_found' });
      expect(db.folder.create).not.toHaveBeenCalled();
    });

    it('creates at the root when parentId is null', async () => {
      vi.mocked(db.folder.create).mockResolvedValue(folder('n', null) as never);
      const result = await FolderService.createFolder({ userId: 'u', name: 'n', parentId: null });
      expect(result.kind).toBe('ok');
      expect(db.folder.create).toHaveBeenCalledOnce();
    });
  });

  describe('updateFolder', () => {
    it('returns not_found without updating', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue(null);
      const result = await FolderService.updateFolder({ userId: 'u', id: 'a' });
      expect(result).toEqual({ kind: 'not_found' });
      expect(db.folder.update).not.toHaveBeenCalled();
    });

    it('rejects self-parenting', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue({ id: 'a' } as never);
      const result = await FolderService.updateFolder({ userId: 'u', id: 'a', parentId: 'a' });
      expect(result).toEqual({ kind: 'self_parent' });
    });

    it('rejects cycles', async () => {
      vi.mocked(db.folder.findFirst).mockImplementation((async (args: unknown) => {
        const id = (args as { where: { id: string } }).where.id;
        if (id === 'a') return { id: 'a' } as never;
        if (id === 'parent') return folder('parent', 'a') as never;
        return null;
      }) as never);
      const result = await FolderService.updateFolder({ userId: 'u', id: 'a', parentId: 'parent' });
      expect(result).toEqual({ kind: 'cycle' });
      expect(db.folder.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteFolderCascade', () => {
    function mockFolderChain(levels: number): string[] {
      const folderIds = Array.from({ length: levels }, (_, index) => `folder-${index}`);
      const childByParent = new Map(
        folderIds.slice(1).map((child, index) => [folderIds[index]!, { id: child }])
      );
      vi.mocked(db.folder.findFirst).mockResolvedValue({ id: folderIds[0] } as never);
      vi.mocked(db.folder.findMany).mockImplementation(({ where } = {}) => {
        const parent = where?.parentId;
        if (!parent || typeof parent !== 'object' || !Array.isArray(parent.in)) {
          throw new Error('Expected a parentId frontier for the folder lookup');
        }
        const children = parent.in.flatMap(id => {
          const child = childByParent.get(id);
          return child ? [child] : [];
        });
        return Promise.resolve(children) as never;
      });
      return folderIds;
    }

    it('returns not_found without touching the database', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue(null);
      const result = await FolderService.deleteFolderCascade('u', 'a');
      expect(result).toEqual({ kind: 'not_found' });
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('deletes the folder, its descendants, and their files in one transaction', async () => {
      vi.mocked(db.folder.findFirst).mockResolvedValue({ id: 'root' } as never);
      vi.mocked(db.folder.findMany).mockImplementation((async (args: unknown) => {
        const ids = (args as { where: { parentId: { in: string[] } } }).where.parentId.in;
        if (ids.includes('root')) return [folder('child')] as never;
        return [] as never;
      }) as never);
      const result = await FolderService.deleteFolderCascade('u', 'root');
      expect(result).toEqual({ kind: 'ok' });
      expect(db.$transaction).toHaveBeenCalledOnce();
      const ops = vi.mocked(db.$transaction).mock.calls[0]?.[0];
      expect(ops).toHaveLength(2);
    });

    it('deletes every folder when the hierarchy reaches the depth limit', async () => {
      const ids = mockFolderChain(MAX_FOLDER_DEPTH);

      await expect(FolderService.deleteFolderCascade('u', ids[0]!)).resolves.toEqual({
        kind: 'ok',
      });
      expect(db.folder.deleteMany).toHaveBeenCalledExactlyOnceWith({
        where: { userId: 'u', id: { in: ids } },
      });
      expect(db.file.deleteMany).toHaveBeenCalledExactlyOnceWith({
        where: { userId: 'u', folderId: { in: ids } },
      });
      expect(db.$transaction).toHaveBeenCalledOnce();
    });

    it('refuses a hierarchy one level beyond the limit without deleting anything', async () => {
      const ids = mockFolderChain(MAX_FOLDER_DEPTH + 1);

      await expect(FolderService.deleteFolderCascade('u', ids[0]!)).resolves.toEqual({
        kind: 'too_deep',
      });
      expect(db.folder.deleteMany).not.toHaveBeenCalled();
      expect(db.file.deleteMany).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    });
  });
});
