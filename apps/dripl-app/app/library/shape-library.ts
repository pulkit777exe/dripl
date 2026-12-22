import { CanvasContentSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { MAX_IMPORT_BYTES, parseDriplDocument } from '@/utils/export/native';

export interface SavedShapeSet {
  id: string;
  name: string;
  elements: DriplElement[];
}

const VERSION = 1;

export function shapeLibraryPrefix(userId?: string) {
  const scope = userId ? `account:${encodeURIComponent(userId)}` : 'guest';
  return `dripl:shape-library:v${VERSION}:${scope}:`;
}

export function readShapeLibrary(storage: Storage, prefix: string): SavedShapeSet[] {
  const entries: SavedShapeSet[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const raw = storage.getItem(key);
    if (!raw) continue;
    try {
      const record = JSON.parse(raw);
      if (
        record?.version !== VERSION ||
        typeof record.name !== 'string' ||
        !Array.isArray(record.elements) ||
        record.elements.length > MAX_SCENE_ELEMENTS
      )
        continue;
      const parsed = CanvasContentSchema.safeParse(record.elements);
      if (
        parsed.success &&
        new Set(parsed.data.map(element => element.id)).size === parsed.data.length
      ) {
        entries.push({
          id: key.slice(prefix.length),
          name: record.name,
          elements: parsed.data as DriplElement[],
        });
      }
    } catch {
      /* skip invalid entry */
    }
  }
  return entries.sort(
    (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
  );
}

export async function importShapeSet(file: File): Promise<SavedShapeSet> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error('This file exceeds the Dripl import size limit.');
  }

  let parsed;
  try {
    parsed = parseDriplDocument(await file.text());
  } catch {
    throw new Error('This file could not be read as a Dripl drawing.');
  }
  if (
    parsed.partial ||
    parsed.dropped > 0 ||
    new Set(parsed.elements.map(element => element.id)).size !== parsed.elements.length
  ) {
    throw new Error('This drawing contains invalid or duplicate elements.');
  }

  const elements = parsed.elements.filter(element => !element.isDeleted);
  if (elements.length === 0) throw new Error('There are no shapes to import.');

  return {
    id: crypto.randomUUID(),
    name:
      file.name
        .replace(/\.(dripl|json)$/i, '')
        .trim()
        .slice(0, 200) || 'Imported shapes',
    elements,
  };
}

export function saveShapeSet(storage: Storage, prefix: string, entry: SavedShapeSet) {
  storage.setItem(
    prefix + entry.id,
    JSON.stringify({
      version: VERSION,
      name: entry.name,
      elements: entry.elements,
    })
  );
}
