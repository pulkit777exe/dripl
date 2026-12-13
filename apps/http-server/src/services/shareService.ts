import { randomBytes } from 'node:crypto';
import { db } from '@dripl/db';
import { parseStoredFileContent } from '../lib/encrypt';
import { isValidSceneString } from '../lib/sceneValidation';

export interface ResolveShareResult {
  file: {
    id: string;
    name: string;
    updatedAt: Date;
  };
  permission: string;
  encryptedPayload: unknown;
  elements: unknown;
  expired: boolean;
}

export type SharePermission = 'view' | 'edit';

export type UpsertShareResult =
  | { kind: 'ok'; token: string | null; expiresAt: Date | null }
  | { kind: 'not_found' }
  | { kind: 'forbidden' };

const TOKEN_BYTES = 24;

function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export class ShareService {
  static async resolveShare(token: string): Promise<ResolveShareResult | null> {
    const file = await db.file.findFirst({
      where: { shareToken: token },
      select: {
        id: true,
        name: true,
        content: true,
        sharePermission: true,
        shareExpiresAt: true,
        updatedAt: true,
      },
    });

    if (!file || !file.sharePermission) return null;

    const metadata = {
      file: { id: file.id, name: file.name, updatedAt: file.updatedAt },
      permission: file.sharePermission,
    };
    if (file.shareExpiresAt && file.shareExpiresAt.getTime() <= Date.now()) {
      return { ...metadata, expired: true, encryptedPayload: null, elements: null };
    }

    const parsed = parseStoredFileContent(file.content);
    return {
      ...metadata,
      encryptedPayload: parsed.encryptedPayload,
      elements: parsed.encryptedPayload
        ? null
        : isValidSceneString(file.content)
          ? parsed.elements
          : [],
      expired: false,
    };
  }

  static async upsertShareToken(
    fileId: string,
    userId: string,
    permission: SharePermission | null,
    expiresAt: Date
  ): Promise<UpsertShareResult> {
    const file = await db.file.findFirst({
      where: { id: fileId },
      select: {
        id: true,
        userId: true,
        shareToken: true,
        sharePermission: true,
        shareExpiresAt: true,
        updatedAt: true,
      },
    });

    if (!file) return { kind: 'not_found' };
    if (file.userId !== userId) return { kind: 'forbidden' };

    if (permission === null) {
      const revoked = await db.file.updateMany({
        where: { id: fileId, userId, updatedAt: file.updatedAt },
        data: { shareToken: null, sharePermission: null, shareExpiresAt: null },
      });
      if (revoked.count === 0) return { kind: 'not_found' };
      return { kind: 'ok', token: null, expiresAt: null };
    }

    if (
      file.shareToken &&
      file.sharePermission === permission &&
      (!file.shareExpiresAt || file.shareExpiresAt.getTime() > Date.now())
    ) {
      const nextExpiry =
        !file.shareExpiresAt || file.shareExpiresAt.getTime() < expiresAt.getTime()
          ? expiresAt
          : file.shareExpiresAt;
      if (nextExpiry.getTime() !== file.shareExpiresAt?.getTime()) {
        const refreshed = await db.file.updateMany({
          where: { id: fileId, userId, updatedAt: file.updatedAt },
          data: { shareExpiresAt: nextExpiry },
        });
        if (refreshed.count === 0) return { kind: 'not_found' };
      }
      return { kind: 'ok', token: file.shareToken, expiresAt: nextExpiry };
    }

    const token = generateToken();
    const updated = await db.file.updateMany({
      where: { id: fileId, userId, updatedAt: file.updatedAt },
      data: { shareToken: token, sharePermission: permission, shareExpiresAt: expiresAt },
    });
    if (updated.count === 0) return { kind: 'not_found' };
    return { kind: 'ok', token, expiresAt };
  }
}
