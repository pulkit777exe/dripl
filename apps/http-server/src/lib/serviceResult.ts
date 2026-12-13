import type { Response } from 'express';
import { sendError } from './response';

const KIND_TO_HTTP: Record<string, { status: number; code: string; message: string }> = {
  not_found: { status: 404, code: 'NOT_FOUND', message: 'Not found' },
  forbidden: { status: 403, code: 'FORBIDDEN', message: 'Forbidden' },
  conflict: { status: 409, code: 'CONFLICT', message: 'Conflict' },
  expired: { status: 410, code: 'EXPIRED', message: 'Expired' },
  rate_limited: { status: 429, code: 'RATE_LIMITED', message: 'Rate limit exceeded' },
  quota_exceeded: { status: 403, code: 'FORBIDDEN', message: 'Quota exceeded' },
  folder_not_found: { status: 404, code: 'NOT_FOUND', message: 'Folder not found' },
  invalid_scene: { status: 400, code: 'INVALID_SCENE', message: 'Invalid scene content' },
  parent_not_found: { status: 404, code: 'NOT_FOUND', message: 'Parent folder not found' },
  self_parent: { status: 400, code: 'CANNOT_RE_PARENT', message: 'Invalid parent' },
  cycle: { status: 400, code: 'CANNOT_RE_PARENT', message: 'Invalid hierarchy' },
  too_deep: { status: 409, code: 'FOLDER_HIERARCHY_TOO_DEEP', message: 'Hierarchy too deep' },
  owner_self: { status: 400, code: 'INVALID_PAYLOAD', message: 'Invalid request' },
};

export const KNOWN_ERROR_KINDS: readonly string[] = Object.keys(KIND_TO_HTTP);

export function sendServiceError<Result extends { kind: string }>(
  res: Response,
  result: Result,
  messages: { [Kind in Exclude<Result['kind'], 'ok'>]: string }
): boolean {
  if (result.kind === 'ok') return false;
  const mapping = KIND_TO_HTTP[result.kind];
  if (!mapping) {
    throw new Error(`Unmapped service result kind: ${result.kind}`);
  }
  const message = messages[result.kind as Exclude<Result['kind'], 'ok'>] ?? mapping.message;
  sendError(res, mapping.status, mapping.code, message);
  return true;
}
