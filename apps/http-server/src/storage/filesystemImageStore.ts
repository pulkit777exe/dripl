import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertImageKey, ImageStoreError, type ImageStore } from './imageStore';

export function createFilesystemImageStore(directory: string): ImageStore {
  const pathFor = (key: string): string => join(directory, assertImageKey(key));

  return {
    kind: 'filesystem',

    async put(key: string, body: Buffer, _contentType: string): Promise<void> {
      const filePath = pathFor(key);
      try {
        await mkdir(directory, { recursive: true });
        await writeFile(filePath, body);
      } catch (error) {
        throw new ImageStoreError({
          code: 'local_io',
          storeKind: 'filesystem',
          message: `Failed to write image ${key}: ${describe(error)}`,
        });
      }
    },

    async get(key: string): Promise<Buffer | null> {
      const filePath = pathFor(key);
      try {
        return await readFile(filePath);
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT')) return null;
        throw new ImageStoreError({
          code: 'local_io',
          storeKind: 'filesystem',
          message: `Failed to read image ${key}: ${describe(error)}`,
        });
      }
    },

    async delete(key: string): Promise<void> {
      const filePath = pathFor(key);
      try {
        await unlink(filePath);
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT')) return;
        throw new ImageStoreError({
          code: 'local_io',
          storeKind: 'filesystem',
          message: `Failed to delete image ${key}: ${describe(error)}`,
        });
      }
    },
  };
}

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}
