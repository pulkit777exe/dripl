import { z } from 'zod';

export { CreateFileSchema, UpdateFileSchema, FileSchema } from './schemas';
export type { CreateFileInput, UpdateFileInput } from './schemas';

export function parseFileListCursor(cursor: string): { timestamp: Date; id?: string } | undefined {
  const separator = cursor.indexOf('~');
  const timestamp = new Date(separator < 0 ? cursor : cursor.slice(0, separator));
  if (!Number.isFinite(timestamp.getTime())) return undefined;
  if (separator < 0) return { timestamp };

  const id = cursor.slice(separator + 1);
  return id ? { timestamp, id } : undefined;
}

const paginatedQuerySchema = z.object({
  search: z.string().trim().min(1).max(200).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  cursor: z
    .string()
    .max(200)
    .refine(cursor => cursor === '' || parseFileListCursor(cursor) !== undefined, 'Invalid cursor')
    .optional(),
});

export function paginatedQuery(): typeof paginatedQuerySchema;
export function paginatedQuery<Extra extends z.ZodRawShape>(
  extra: Extra
): ReturnType<typeof paginatedQuerySchema.extend<Extra>>;
export function paginatedQuery(extra?: z.ZodRawShape) {
  return extra ? paginatedQuerySchema.extend(extra) : paginatedQuerySchema;
}

export type PaginatedQuery = z.output<typeof paginatedQuerySchema>;
export type PaginatedQueryInput = z.input<typeof paginatedQuerySchema>;

export interface Page<T> {
  items: T[];
  total?: number;
  page?: number;
  limit: number;
  nextCursor?: string;
}

export interface FileListPage<T> {
  files: T[];
  total: number;
  page: number;
  limit: number;
  nextCursor: string | null;
}

export const ERROR_CODES = [
  'NOT_FOUND',
  'FORBIDDEN',
  'CONFLICT',
  'EXPIRED',
  'RATE_LIMITED',
  'INVALID_SCENE',
  'CANNOT_RE_PARENT',
  'FOLDER_HIERARCHY_TOO_DEEP',
  'INVALID_PAYLOAD',
  'UNAUTHORIZED',
  'INVALID_QUERY',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
  'FILE_ID_REQUIRED',
  'FOLDER_ID_REQUIRED',
  'INVALID_CREDENTIALS',
  'NEEDS_VERIFICATION',
  'ACCOUNT_LOCKED',
  'TOKEN_REQUIRED',
  'INVALID_GOOGLE_TOKEN',
  'EMAIL_REQUIRED',
  'PASSWORDS_REQUIRED',
  'VERIFICATION_TOKEN_REQUIRED',
  'VALIDATION_ERROR',
  'INVALID_IMAGE_ID',
  'INVALID_CONTENT_TYPE',
  'INVALID_IMAGE',
  'CSRF_TOKEN_MISSING',
  'CSRF_TOKEN_INVALID',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export const FileSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  preview: z.string().nullable(),
  folderId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type FileSummary = z.infer<typeof FileSummarySchema>;

export interface SharedFileSummary {
  id: string;
  name: string;
  preview: string | null;
  createdAt: string;
  updatedAt: string;
  userId: string | null;
  sharedAt: string;
  sharedBy: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  } | null;
}

export interface FileRecipient {
  id: string;
  name: string | null;
  email: string;
}

export const FolderSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  fileCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type FolderSummary = z.infer<typeof FolderSummarySchema>;

export const RoomSummarySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  isPublic: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  ownerId: z.string().optional(),
});

export type RoomSummary = z.infer<typeof RoomSummarySchema>;
