import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { sendError } from '../lib/response';
import { defineRoute } from '../lib/route';
import { sendServiceError } from '../lib/serviceResult';
import { shareExpiryFields } from '../lib/shareExpiry';
import { FileService } from '../services/fileService';
import {
  MAX_FILE_CONTENT_BYTES,
  paginatedQuery,
  type FileListPage,
  type FileSummary,
  type SharedFileSummary,
} from '@dripl/common';

const listFilesQuerySchema = paginatedQuery({
  folderId: z.string().trim().min(1).max(100).optional(),
});

type FileListItem = Omit<FileSummary, 'createdAt' | 'updatedAt'> & {
  createdAt: Date;
  updatedAt: Date;
};

type SharedFileListItem = Omit<SharedFileSummary, 'createdAt' | 'updatedAt' | 'sharedAt'> & {
  createdAt: Date;
  updatedAt: Date;
  sharedAt: Date;
};

const createFileSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  folderId: z.string().trim().min(1).max(100).nullable().optional(),
  content: z.unknown().optional(),
  preview: z.string().max(2_000_000).nullable().optional(),
});

const patchFileSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  content: z.unknown().optional(),
  preview: z.string().max(2_000_000).nullable().optional(),
  folderId: z.string().trim().min(1).max(100).nullable().optional(),
  expectedUpdatedAt: z.coerce.date().optional(),
});

const createShareSchema = z.object({
  permission: z.enum(['view', 'edit']).default('view'),
  ...shareExpiryFields,
});

const listSharedFilesQuerySchema = paginatedQuery();

const filesRouter: Router = Router();

filesRouter.get(
  '/',
  defineRoute({
    auth: 'required',
    query: listFilesQuerySchema,
    invalidQuery: { message: 'Invalid file query parameters' },
    event: 'list_files_error',
    internalError: 'Failed to list files',
    handler: async ({ userId, query, req, res }) => {
      const { search, folderId, page, limit, cursor } = query;

      const result = await FileService.listFiles({
        userId,
        search,
        folderId,
        limit,
        page,
        cursor,
      });

      const stableBody = {
        files: result.files,
        total: result.total,
        page,
        limit,
        nextCursor: result.nextCursor,
      } satisfies FileListPage<FileListItem>;

      const responseHash = createHash('md5').update(JSON.stringify(stableBody)).digest('hex');
      const etag = `"${responseHash}"`;

      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }

      res.set('Cache-Control', 'private, max-age=0, must-revalidate');
      res.set('ETag', etag);
      res.json(stableBody);
    },
  })
);

filesRouter.get(
  '/shared',
  defineRoute({
    auth: 'required',
    query: listSharedFilesQuerySchema,
    invalidQuery: { message: 'Invalid query parameters' },
    event: 'list_shared_files_error',
    internalError: 'Failed to list shared files',
    handler: async ({ userId, query, res }) => {
      const { search, page, limit, cursor } = query;

      const result = await FileService.listSharedFiles({
        userId,
        search,
        limit,
        page,
        cursor,
      });

      res.json({
        files: result.files,
        total: result.total,
        page,
        limit,
        nextCursor: result.nextCursor,
      } satisfies FileListPage<SharedFileListItem>);
    },
  })
);

filesRouter.post(
  '/',
  defineRoute({
    auth: 'required',
    body: createFileSchema,
    invalidBody: { message: 'Invalid create file payload' },
    errors: {
      folder_not_found: 'Folder not found',
      invalid_scene: 'Invalid scene content',
    },
    event: 'create_file_error',
    internalError: 'Failed to create file',
    handler: async ({ userId, body, res }) => {
      const payload = body;

      const contentString =
        payload.content !== undefined ? JSON.stringify(payload.content) : undefined;

      if (contentString !== undefined) {
        const contentSize = Buffer.byteLength(contentString, 'utf8');
        if (contentSize > MAX_FILE_CONTENT_BYTES) {
          sendError(
            res,
            413,
            'PAYLOAD_TOO_LARGE',
            `File content too large (${contentSize} bytes, max ${MAX_FILE_CONTENT_BYTES})`
          );
          return;
        }
      }

      const result = await FileService.createFile({
        userId,
        name: payload.name,
        folderId: payload.folderId,
        content: contentString ?? payload.content,
        preview: payload.preview,
      });

      if (result && 'kind' in result && result.kind === 'quota_exceeded') {
        sendServiceError(res, result, {
          quota_exceeded: `Free plan limit reached (${result.limit} canvases). Delete one or upgrade to Premium.`,
        });
        return;
      }
      if (result && 'kind' in result) return result;

      res.status(201).json(result.file);
      return result;
    },
  })
);

filesRouter.get(
  '/:id',
  defineRoute({
    auth: 'required',
    event: 'get_file_error',
    internalError: 'Failed to load file',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      if (!id) {
        sendError(res, 400, 'FILE_ID_REQUIRED', 'File id is required');
        return;
      }

      const file = await FileService.getFile(userId, id);

      if (!file) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }

      res.json({ file });
    },
  })
);

filesRouter.get(
  '/:id/shared',
  defineRoute({
    auth: 'required',
    event: 'get_shared_file_error',
    internalError: 'Failed to load shared file',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      const file = id ? await FileService.getSharedFileMetadata(userId, id) : null;
      if (!file) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }
      res.json({ file });
    },
  })
);

filesRouter.get(
  '/:id/recipients',
  defineRoute({
    auth: 'required',
    event: 'list_file_recipients_error',
    internalError: 'Failed to list recipients',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const recipients = await FileService.listRecipients(userId, id);
      if (!recipients) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }
      res.json({ recipients });
    },
  })
);

filesRouter.post(
  '/:id/recipients',
  defineRoute({
    auth: 'required',
    body: z.object({ email: z.string().trim().email().max(254) }),
    invalidBody: { message: 'Enter a valid email address' },
    event: 'grant_file_recipient_error',
    internalError: 'Failed to grant access',
    handler: async ({ userId, body, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const result = await FileService.grantRecipient(userId, id, body.email);
      if (result.kind === 'not_found') {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }
      if (result.kind === 'recipient_unavailable') {
        sendError(res, 400, 'RECIPIENT_UNAVAILABLE', 'Choose another verified Dripl account');
        return;
      }
      res.json({ recipient: result.recipient });
    },
  })
);

filesRouter.delete(
  '/:id/recipients/:recipientId',
  defineRoute({
    auth: 'required',
    event: 'revoke_file_recipient_error',
    internalError: 'Failed to revoke access',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const recipientId = typeof req.params.recipientId === 'string' ? req.params.recipientId : '';
      if (!(await FileService.revokeRecipient(userId, id, recipientId))) {
        sendError(res, 404, 'NOT_FOUND', 'Recipient access not found');
        return;
      }
      res.json({ success: true });
    },
  })
);

filesRouter.patch(
  '/:id',
  defineRoute({
    auth: 'required',
    body: patchFileSchema,
    invalidBody: { message: 'Invalid update file payload' },
    errors: {
      folder_not_found: 'Folder not found',
      invalid_scene: 'Invalid scene content',
      conflict: 'File changed while saving',
    },
    event: 'update_file_error',
    internalError: 'Failed to update file',
    handler: async ({ userId, body, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      if (!id) {
        sendError(res, 400, 'FILE_ID_REQUIRED', 'File id is required');
        return;
      }

      const payload = body;

      const contentString =
        payload.content !== undefined ? JSON.stringify(payload.content) : undefined;

      if (contentString !== undefined) {
        const contentSize = Buffer.byteLength(contentString, 'utf8');
        if (contentSize > MAX_FILE_CONTENT_BYTES) {
          sendError(
            res,
            413,
            'PAYLOAD_TOO_LARGE',
            `File content too large (${contentSize} bytes, max ${MAX_FILE_CONTENT_BYTES})`
          );
          return;
        }
      }

      const result = await FileService.updateFile({
        userId,
        fileId: id,
        name: payload.name,
        content: contentString ?? payload.content,
        preview: payload.preview,
        folderId: payload.folderId,
        expectedUpdatedAt: payload.expectedUpdatedAt,
      });

      if (!result) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }

      if ('kind' in result) return result;

      res.json({ file: result.file });
      return result;
    },
  })
);

filesRouter.delete(
  '/:id',
  defineRoute({
    auth: 'required',
    event: 'delete_file_error',
    internalError: 'Failed to delete file',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      if (!id) {
        sendError(res, 400, 'FILE_ID_REQUIRED', 'File id is required');
        return;
      }

      const deleted = await FileService.deleteFile(userId, id);

      if (!deleted) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }

      res.status(204).send();
    },
  })
);

filesRouter.post(
  '/:id/share',
  defineRoute({
    auth: 'required',
    errors: {
      invalid_scene: 'Invalid scene content',
      conflict: 'Share changed while creating; retry',
    },
    event: 'share_file_error',
    internalError: 'Failed to create share link',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      if (!id) {
        sendError(res, 400, 'FILE_ID_REQUIRED', 'File id is required');
        return;
      }

      const parsedBody = createShareSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        res.status(400).json({
          error: 'INVALID_PAYLOAD',
          message: 'Invalid share payload',
          statusCode: 400,
          details: parsedBody.error.flatten(),
        });
        return;
      }

      const result = await FileService.createShare({
        userId,
        fileId: id,
        permission: parsedBody.data.permission,
        expiresAt: parsedBody.data.expiresAt,
        expiresInHours: parsedBody.data.expiresInHours,
      });

      if (!result) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }
      if ('kind' in result) return result;

      res.status(201).json({
        token: result.token,
        permission: result.permission,
        expiresAt: result.expiresAt,
        shareUrl: result.shareUrl,
      });
      return result;
    },
  })
);

filesRouter.delete(
  '/:id/share',
  defineRoute({
    auth: 'required',
    event: 'revoke_share_error',
    internalError: 'Failed to revoke share link',
    handler: async ({ userId, req, res }) => {
      const id = typeof req.params.id === 'string' ? req.params.id : null;
      if (!id) {
        sendError(res, 400, 'FILE_ID_REQUIRED', 'File id is required');
        return;
      }

      const revoked = await FileService.revokeShare(userId, id);

      if (!revoked) {
        sendError(res, 404, 'NOT_FOUND', 'File not found');
        return;
      }

      res.status(204).send();
    },
  })
);

export { filesRouter };
