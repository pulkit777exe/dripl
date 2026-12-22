import { randomBytes } from 'node:crypto';
import { parseFileListCursor } from '@dripl/common';
import { db, type Prisma } from '@dripl/db';
import { isValidSceneContent, isValidSceneString } from '../lib/sceneValidation';
import {
  buildEncryptedShare,
  parseStoredFileContent,
  serializeStoredFileContent,
} from '../lib/encrypt';
import { resolveShareExpiry } from '../lib/shareExpiry';

export const FREE_PLAN_FILE_LIMIT = 3;

function toContentString(content: unknown): string {
  return typeof content === 'string' ? content : JSON.stringify(content);
}

function nextListCursor(last: { id: string; timestamp: Date }, next?: Date): string {
  const timestamp = last.timestamp.toISOString();
  return next?.getTime() === last.timestamp.getTime() ? `${timestamp}~${last.id}` : timestamp;
}

export type CreateFileResult =
  | { file: { id: string; name: string } }
  | { kind: 'quota_exceeded'; limit: number }
  | { kind: 'folder_not_found' }
  | { kind: 'invalid_scene' };

export type UpdateFileResult =
  | { file: Record<string, unknown> }
  | { kind: 'folder_not_found' }
  | { kind: 'invalid_scene' }
  | { kind: 'conflict' }
  | null;

export type CreateShareResult =
  | { token: string; permission: string; expiresAt: Date; shareUrl: string }
  | { kind: 'invalid_scene' }
  | { kind: 'conflict' }
  | null;

export interface ListFilesOptions {
  userId: string;
  search?: string;
  folderId?: string;
  limit: number;
  page?: number;
  cursor?: string;
}

interface SharedFileRecord {
  createdAt: Date;
  file: {
    id: string;
    name: string;
    preview: string | null;
    createdAt: Date;
    updatedAt: Date;
    userId: string | null;
    user: { id: string; name: string | null; email: string | null; image: string | null } | null;
  };
}

export interface CreateFileOptions {
  userId: string;
  name?: string;
  folderId?: string | null;
  content?: unknown;
  preview?: string | null;
}

export interface UpdateFileOptions {
  userId: string;
  fileId: string;
  name?: string;
  content?: unknown;
  preview?: string | null;
  folderId?: string | null;
  expectedUpdatedAt?: Date;
}

export interface CreateShareOptions {
  userId: string;
  fileId: string;
  permission: 'view' | 'edit';
  expiresAt?: Date;
  expiresInHours?: number;
}

export interface ListSharedFilesOptions {
  userId: string;
  search?: string;
  limit: number;
  page?: number;
  cursor?: string;
}

export class FileService {
  static async ensureFolderOwnership(
    userId: string,
    folderId: string | null | undefined
  ): Promise<boolean> {
    if (!folderId) return true;
    const folder = await db.folder.findFirst({
      where: { id: folderId, userId },
      select: { id: true },
    });
    return Boolean(folder);
  }

  static async listFiles(options: ListFilesOptions) {
    const { userId, search, folderId, limit, page = 1, cursor } = options;
    const position = cursor ? parseFileListCursor(cursor) : undefined;
    const isCursorBased = position !== undefined;
    const skip = isCursorBased ? 0 : Math.max(0, (page - 1) * limit);

    const countWhere = {
      userId,
      ...(typeof folderId === 'string' ? { folderId } : {}),
      ...(typeof search === 'string'
        ? { name: { contains: search, mode: 'insensitive' as const } }
        : {}),
    };
    const where: Prisma.FileWhereInput = { ...countWhere };
    if (position?.id) {
      where.OR = [
        { updatedAt: { lt: position.timestamp } },
        { updatedAt: position.timestamp, id: { lt: position.id } },
      ];
    } else if (position) {
      where.updatedAt = { lt: position.timestamp };
    }

    const [rows, total] = await Promise.all([
      db.file.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit + 1,
        select: {
          id: true,
          name: true,
          preview: true,
          folderId: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      db.file.count({ where: countWhere }),
    ]);

    const files = rows.slice(0, limit);
    const last = files[limit - 1];
    const nextCursor = last
      ? nextListCursor({ id: last.id, timestamp: last.updatedAt }, rows[limit]?.updatedAt)
      : null;

    return { files, total, nextCursor, isCursorBased };
  }

  static async listSharedFiles(options: ListSharedFilesOptions) {
    const { userId, search, limit, page = 1, cursor } = options;
    const position = cursor ? parseFileListCursor(cursor) : undefined;
    const isCursorBased = position !== undefined;
    const skip = isCursorBased ? 0 : Math.max(0, (page - 1) * limit);

    const countWhere = {
      userId,
      ...(typeof search === 'string'
        ? { file: { name: { contains: search, mode: 'insensitive' as const } } }
        : {}),
    };
    const where: Prisma.SharedFileWhereInput = { ...countWhere };
    if (position?.id) {
      where.OR = [
        { createdAt: { lt: position.timestamp } },
        { createdAt: position.timestamp, id: { lt: position.id } },
      ];
    } else if (position) {
      where.createdAt = { lt: position.timestamp };
    }

    const [sharedFiles, total] = await Promise.all([
      db.sharedFile.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit + 1,
        select: {
          id: true,
          createdAt: true,
          file: {
            select: {
              id: true,
              name: true,
              preview: true,
              createdAt: true,
              updatedAt: true,
              userId: true,
              user: {
                select: {
                  id: true,
                  name: true,
                  email: true,
                  image: true,
                },
              },
            },
          },
        },
      }),
      db.sharedFile.count({ where: countWhere }),
    ]);

    const last = sharedFiles[limit - 1];
    const nextCursor = last
      ? nextListCursor({ id: last.id, timestamp: last.createdAt }, sharedFiles[limit]?.createdAt)
      : null;

    const files = sharedFiles.slice(0, limit).map((sf: SharedFileRecord) => ({
      ...sf.file,
      sharedAt: sf.createdAt,
      sharedBy: sf.file.user,
    }));

    return { files, total, nextCursor, isCursorBased };
  }

  static async createFile(options: CreateFileOptions): Promise<CreateFileResult> {
    const { userId, name, folderId: rawFolderId, content, preview } = options;
    const folderId = rawFolderId ?? null;

    const ownedFileCount = await db.file.count({ where: { userId } });
    if (ownedFileCount >= FREE_PLAN_FILE_LIMIT) {
      return { kind: 'quota_exceeded', limit: FREE_PLAN_FILE_LIMIT } as const;
    }

    const hasFolderAccess = await FileService.ensureFolderOwnership(userId, folderId);
    if (!hasFolderAccess) {
      return { kind: 'folder_not_found' } as const;
    }

    const rawContent = content !== undefined ? content : [];
    const contentString = toContentString(rawContent);
    if (!isValidSceneString(contentString)) {
      return { kind: 'invalid_scene' } as const;
    }
    const contentRecord = parseStoredFileContent(contentString);

    const file = await db.file.create({
      data: {
        name: name ?? 'Untitled file',
        userId,
        folderId,
        preview: preview ?? null,
        content: serializeStoredFileContent(contentRecord),
      },
      select: { id: true, name: true },
    });

    return { file };
  }

  static async getFile(userId: string, fileId: string) {
    const file = await db.file.findFirst({
      where: { id: fileId, userId },
    });

    if (!file) return null;

    const parsedContent = parseStoredFileContent(file.content);
    const elements = isValidSceneString(file.content) ? parsedContent.elements : [];

    return {
      id: file.id,
      name: file.name,
      preview: file.preview,
      folderId: file.folderId,
      content: elements,
      appState: parsedContent.appState ?? null,
      encryptedPayload: parsedContent.encryptedPayload,
      shareToken: file.shareToken,
      sharePermission: file.sharePermission,
      shareExpiresAt: file.shareExpiresAt,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    };
  }

  static async getSharedFileMetadata(userId: string, fileId: string) {
    const grant = await db.sharedFile.findFirst({
      where: { userId, fileId },
      select: { file: { select: { id: true, name: true } } },
    });
    return grant?.file ?? null;
  }

  static async listRecipients(userId: string, fileId: string) {
    const file = await db.file.findFirst({ where: { id: fileId, userId }, select: { id: true } });
    if (!file) return null;
    const grants = await db.sharedFile.findMany({
      where: { fileId, file: { userId } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { user: { select: { id: true, email: true, name: true } } },
    });
    return grants.map(grant => grant.user);
  }

  static async grantRecipient(userId: string, fileId: string, email: string) {
    const file = await db.file.findFirst({ where: { id: fileId, userId }, select: { id: true } });
    if (!file) return { kind: 'not_found' } as const;
    const recipient = await db.user.findUnique({
      where: { email },
      select: { id: true, name: true, email: true, emailVerified: true },
    });
    if (!recipient || !recipient.emailVerified || recipient.id === userId) {
      return { kind: 'recipient_unavailable' } as const;
    }
    await db.sharedFile.createMany({
      data: [{ fileId, userId: recipient.id }],
      skipDuplicates: true,
    });
    return {
      kind: 'ok',
      recipient: { id: recipient.id, name: recipient.name, email: recipient.email },
    } as const;
  }

  static async revokeRecipient(userId: string, fileId: string, recipientId: string) {
    const file = await db.file.findFirst({ where: { id: fileId, userId }, select: { id: true } });
    if (!file) return false;
    await db.sharedFile.deleteMany({
      where: { fileId, userId: recipientId, file: { userId } },
    });
    return true;
  }

  static async updateFile(options: UpdateFileOptions): Promise<UpdateFileResult> {
    const {
      userId,
      fileId,
      name,
      content,
      preview,
      folderId: rawFolderId,
      expectedUpdatedAt,
    } = options;

    const existing = await db.file.findFirst({
      where: { id: fileId, userId },
    });

    if (!existing) return null;

    const folderId = rawFolderId !== undefined ? rawFolderId : existing.folderId;
    const hasFolderAccess = await FileService.ensureFolderOwnership(userId, folderId);
    if (!hasFolderAccess) {
      return { kind: 'folder_not_found' } as const;
    }

    const contentString = content !== undefined ? toContentString(content) : undefined;
    if (contentString !== undefined && !isValidSceneString(contentString)) {
      return { kind: 'invalid_scene' } as const;
    }

    const existingContent = parseStoredFileContent(existing.content);
    const requestedContent =
      contentString !== undefined ? parseStoredFileContent(contentString) : existingContent;
    const nextContent = {
      ...requestedContent,
      encryptedPayload: requestedContent.encryptedPayload ?? existingContent.encryptedPayload,
      encryptedAt: requestedContent.encryptedAt ?? existingContent.encryptedAt,
      appState: requestedContent.appState ?? existingContent.appState ?? null,
    };

    const updatedRows = await db.file.updateManyAndReturn({
      where: {
        id: existing.id,
        userId,
        updatedAt: expectedUpdatedAt ?? existing.updatedAt,
      },
      data: {
        name,
        preview,
        folderId,
        content:
          content !== undefined
            ? serializeStoredFileContent({
                elements: nextContent.elements,
                encryptedPayload: nextContent.encryptedPayload,
                encryptedAt: nextContent.encryptedAt,
                appState: nextContent.appState ?? null,
              })
            : undefined,
      },
      select: { id: true, name: true, preview: true, folderId: true, updatedAt: true },
    });

    const updated = updatedRows[0];
    if (!updated) {
      return { kind: 'conflict' } as const;
    }

    return { file: updated };
  }

  static async deleteFile(userId: string, fileId: string): Promise<boolean> {
    const file = await db.file.findFirst({
      where: { id: fileId, userId },
      select: { id: true },
    });

    if (!file) return false;

    await db.file.delete({ where: { id: file.id } });
    return true;
  }

  static async createShare(options: CreateShareOptions): Promise<CreateShareResult> {
    const { userId, fileId, permission, expiresAt: explicitExpiry, expiresInHours } = options;

    const file = await db.file.findFirst({
      where: { id: fileId, userId },
    });

    if (!file) return null;

    const token = randomBytes(24).toString('base64url');
    const baseUrl = (
      process.env.NEXT_PUBLIC_APP_URL ??
      process.env.FRONTEND_URL ??
      'http://localhost:3000'
    ).replace(/\/$/, '');
    const baseShareUrl = `${baseUrl}/share/${token}`;
    const parsedContent = parseStoredFileContent(file.content);
    if (!isValidSceneContent(parsedContent.elements)) {
      return { kind: 'invalid_scene' } as const;
    }
    const { shareUrl, encryptedPayload } = await buildEncryptedShare(
      baseShareUrl,
      parsedContent.elements
    );
    const expiresAt = resolveShareExpiry({ expiresAt: explicitExpiry, expiresInHours });

    const updated = await db.file.updateMany({
      where: { id: file.id, userId, updatedAt: file.updatedAt },
      data: {
        shareToken: token,
        sharePermission: permission,
        shareExpiresAt: expiresAt,
        content: serializeStoredFileContent({
          elements: parsedContent.elements,
          encryptedPayload,
          encryptedAt: new Date().toISOString(),
          appState: parsedContent.appState ?? null,
        }),
      },
    });
    if (updated.count === 0) {
      return { kind: 'conflict' } as const;
    }

    return { token, permission, expiresAt, shareUrl };
  }

  static async revokeShare(userId: string, fileId: string): Promise<boolean> {
    const file = await db.file.findFirst({
      where: { id: fileId, userId },
    });

    if (!file) return false;

    await db.file.update({
      where: { id: file.id },
      data: {
        shareToken: null,
        sharePermission: null,
        shareExpiresAt: null,
      },
    });

    return true;
  }
}
