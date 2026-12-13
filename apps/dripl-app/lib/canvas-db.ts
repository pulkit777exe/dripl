import { openDB, type IDBPDatabase } from 'idb';
import { logError, type DriplElement } from '@dripl/common';
import { normalizeElement } from '@/utils/canvasUtils';
import type { LocalCanvasState } from '@/utils/localCanvasStorage';

const DB_NAME = 'dripl-canvas';
const DB_VERSION = 1;
const STORE_NAME = 'canvas-rooms';
export const LOCAL_CANVAS_ID = 'local-canvas';

export const MAX_PERSISTED_ELEMENTS = 50_000;

export interface CanvasRoomData {
  roomId: string;
  elements: DriplElement[];
  lastModified: number;
  revision?: string;
  appState?: LocalCanvasState;
  selectedIds?: string[];
}

export type CanvasRevision = string | number | null;

export function canvasRevision(snapshot: CanvasRoomData | null): CanvasRevision {
  if (!snapshot) return null;
  if (typeof snapshot.revision === 'string') return snapshot.revision;
  return Number.isFinite(snapshot.lastModified) ? snapshot.lastModified : 0;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'roomId' });
        }
      },
    }).catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function saveCanvasToIndexedDB(
  roomId: string,
  elements: DriplElement[]
): Promise<boolean> {
  if (elements.length > MAX_PERSISTED_ELEMENTS) {
    logError(
      JSON.stringify({
        level: 'error',
        event: 'canvas_persist_rejected',
        reason: 'element_count_exceeds_local_limit',
        elementCount: elements.length,
        maxElements: MAX_PERSISTED_ELEMENTS,
      })
    );
    return false;
  }

  try {
    const db = await getDB();
    const data: CanvasRoomData = {
      roomId: roomId.slice(0, 100),
      elements: elements.map(normalizeElement),
      lastModified: Date.now(),
    };
    await db.put(STORE_NAME, data);
    return true;
  } catch (error) {
    logError('Failed to save canvas to IndexedDB:', error);
    return false;
  }
}

export async function saveLocalCanvasToIndexedDB(
  snapshot: Omit<CanvasRoomData, 'roomId'> & { revision: string },
  expectedRevision: CanvasRevision,
  fallbackChanged: () => boolean
): Promise<'saved' | 'conflict' | 'unavailable'> {
  if (snapshot.elements.length > MAX_PERSISTED_ELEMENTS) return 'unavailable';

  try {
    const db = await getDB();
    const elements = snapshot.elements.map(normalizeElement);
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const done = transaction.done;
    void done.catch(() => {});
    const store = transaction.objectStore(STORE_NAME);
    const stored = (await store.get(LOCAL_CANVAS_ID)) as CanvasRoomData | undefined;
    if (canvasRevision(stored ?? null) !== expectedRevision || fallbackChanged()) {
      await done;
      return 'conflict';
    }
    await Promise.all([store.put({ ...snapshot, roomId: LOCAL_CANVAS_ID, elements }), done]);
    return 'saved';
  } catch (error) {
    logError('Failed to save local canvas to IndexedDB:', error);
    return 'unavailable';
  }
}

export async function loadCanvasFromIndexedDB(roomId: string): Promise<DriplElement[]> {
  return (await loadCanvasSnapshotFromIndexedDB(roomId))?.elements ?? [];
}

export async function loadCanvasSnapshotFromIndexedDB(
  roomId: string
): Promise<CanvasRoomData | null> {
  try {
    const db = await getDB();
    const data = await db.get(STORE_NAME, roomId.slice(0, 100));
    if (!Array.isArray(data?.elements)) return null;
    return {
      roomId,
      elements: data.elements.slice(0, MAX_PERSISTED_ELEMENTS).map(normalizeElement),
      lastModified: Number.isFinite(data.lastModified) ? data.lastModified : 0,
      ...(typeof data.revision === 'string' ? { revision: data.revision } : {}),
      ...(data.appState ? { appState: data.appState } : {}),
      ...(Array.isArray(data.selectedIds) ? { selectedIds: data.selectedIds } : {}),
    };
  } catch (error) {
    logError('Failed to load canvas from IndexedDB:', error);
    return null;
  }
}

export async function clearCanvasFromIndexedDB(roomId: string): Promise<void> {
  try {
    const db = await getDB();
    await db.delete(STORE_NAME, roomId.slice(0, 100));
  } catch (error) {
    logError('Failed to clear canvas from IndexedDB:', error);
    throw error;
  }
}

export async function getAllCanvasRooms(): Promise<CanvasRoomData[]> {
  try {
    const db = await getDB();
    return await db.getAll(STORE_NAME);
  } catch (error) {
    logError('Failed to get all canvas rooms from IndexedDB:', error);
    return [];
  }
}
