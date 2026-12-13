import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

const openDB = vi.fn();

vi.mock('idb', () => ({
  openDB: (...args: unknown[]) => openDB(...args),
}));

vi.mock('@dripl/common', async importOriginal => ({
  ...(await importOriginal<typeof import('@dripl/common')>()),
  logError: vi.fn(),
}));

interface StoredRecord {
  roomId: string;
  elements: DriplElement[];
  lastModified: number;
  revision?: string;
}

interface FakeDb {
  objectStoreNames: { contains: (name: string) => boolean };
  createObjectStore: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  getAll: ReturnType<typeof vi.fn>;
  transaction: ReturnType<typeof vi.fn>;
}

function createFakeDb() {
  const records = new Map<string, StoredRecord>();
  const stores: { name: string; keyPath?: string }[] = [];
  let lastTransaction = Promise.resolve();

  const db: FakeDb = {
    objectStoreNames: { contains: (name: string) => stores.some(s => s.name === name) },
    createObjectStore: vi.fn((name: string, opts?: { keyPath?: string }) => {
      stores.push({ name, keyPath: opts?.keyPath });
      return {};
    }),
    put: vi.fn(async (_store: string, value: StoredRecord) => {
      records.set(value.roomId, value);
    }),
    get: vi.fn(async (_store: string, key: string) => records.get(key)),
    delete: vi.fn(async (_store: string, key: string) => {
      records.delete(key);
    }),
    getAll: vi.fn(async () => [...records.values()]),
    transaction: vi.fn(() => {
      const previous = lastTransaction;
      let finish!: () => void;
      const done = new Promise<void>(resolve => {
        finish = resolve;
      });
      lastTransaction = done;
      return {
        objectStore: () => ({
          get: async (key: string) => {
            await previous;
            setTimeout(finish, 0);
            return records.get(key);
          },
          put: async (value: StoredRecord) => records.set(value.roomId, value),
        }),
        done,
      };
    }),
  };

  return { db, records, stores };
}

function useFakeDb(options: { openRejects?: boolean } = {}) {
  const fake = createFakeDb();
  openDB.mockImplementation(
    async (_name: string, _version: number, opts?: { upgrade?: unknown }) => {
      if (options.openRejects) throw new Error('IndexedDB is unavailable (private mode)');
      const upgrade = opts?.upgrade as ((db: FakeDb) => void) | undefined;
      upgrade?.(fake.db);
      return fake.db;
    }
  );
  return fake;
}

async function loadModule() {
  vi.resetModules();
  return import('@/lib/canvas-db');
}

function element(id: string, extra: Record<string, unknown> = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    updated: 1,
    ...extra,
  } as DriplElement;
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

beforeEach(() => {
  openDB.mockReset();
});

describe('revision-checked local canvas save', () => {
  it('allows only one writer to replace the same starting revision', async () => {
    const fake = useFakeDb();
    const { saveLocalCanvasToIndexedDB } = await loadModule();
    const snapshot = (id: string) => ({ elements: [element(id)], lastModified: 40, revision: id });

    const outcomes = await Promise.all([
      saveLocalCanvasToIndexedDB(snapshot('winner'), null, () => false),
      saveLocalCanvasToIndexedDB(snapshot('stale'), null, () => false),
    ]);

    expect(outcomes).toEqual(['saved', 'conflict']);
    expect(fake.records.get('local-canvas')).toMatchObject({
      revision: 'winner',
      elements: [expect.objectContaining({ id: 'winner' })],
    });
    expect(fake.db.transaction).toHaveBeenCalledWith('canvas-rooms', 'readwrite');
    expect(await saveLocalCanvasToIndexedDB(snapshot('next'), 'winner', () => false)).toBe('saved');
  });

  it('refuses to write when the fallback changed since the scene was loaded', async () => {
    const fake = useFakeDb();
    const { saveLocalCanvasToIndexedDB } = await loadModule();
    const candidate = { elements: [element('candidate')], lastModified: 1, revision: 'new' };

    expect(await saveLocalCanvasToIndexedDB(candidate, null, () => true)).toBe('conflict');
    expect(fake.records.has('local-canvas')).toBe(false);
  });
});

describe('connection', () => {
  it('creates the room store with a roomId key path on first open', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();

    await saveCanvasToIndexedDB('room-1', [element('a')]);

    expect(fake.db.createObjectStore).toHaveBeenCalledWith('canvas-rooms', { keyPath: 'roomId' });
    expect(fake.records.has('room-1')).toBe(true);
  });

  it('opens the database once and reuses the connection', async () => {
    useFakeDb();
    const { saveCanvasToIndexedDB, loadCanvasFromIndexedDB } = await loadModule();

    await saveCanvasToIndexedDB('room-1', [element('a')]);
    await loadCanvasFromIndexedDB('room-1');
    await saveCanvasToIndexedDB('room-1', [element('b')]);

    expect(openDB).toHaveBeenCalledTimes(1);
  });

  it('does not recreate the store on a later open', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();

    await saveCanvasToIndexedDB('room-1', [element('a')]);
    const upgrade = openDB.mock.calls[0]![2] as { upgrade: (db: FakeDb) => void };
    upgrade.upgrade(fake.db);

    expect(fake.db.createObjectStore).toHaveBeenCalledTimes(1);
  });
});

describe('saveCanvasToIndexedDB', () => {
  it('stores the whole scene normalised, keyed by a bounded room id', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();
    const longRoomId = 'r'.repeat(150);

    const saved = await saveCanvasToIndexedDB(longRoomId, [
      element('full'),
      { id: 'legacy', type: 'rectangle' } as unknown as DriplElement,
    ]);

    expect(saved).toBe(true);
    const record = fake.records.get('r'.repeat(100))!;
    expect(record.roomId).toBe('r'.repeat(100));
    expect(record.elements.map(e => e.id)).toContain('legacy');
    expect(record.elements.find(e => e.id === 'legacy')).toMatchObject({
      width: 100,
      height: 100,
      strokeColor: '#000000',
    });
    expect(record.lastModified).toBeGreaterThan(0);
  });

  it('replaces the previous snapshot instead of merging into it', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();

    await saveCanvasToIndexedDB('room-1', [element('a'), element('b')]);
    await saveCanvasToIndexedDB('room-1', [element('a')]);

    expect(fake.records.get('room-1')!.elements.map(e => e.id)).toEqual(['a']);
  });

  it('refuses an over-cap scene rather than truncating it', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB, MAX_PERSISTED_ELEMENTS } = await loadModule();
    const tooMany = Array.from({ length: MAX_PERSISTED_ELEMENTS + 1 }, (_, i) => element(`e${i}`));

    const saved = await saveCanvasToIndexedDB('room-1', tooMany);

    expect(saved).toBe(false);
    expect(fake.db.put).not.toHaveBeenCalled();
    expect(fake.records.size).toBe(0);
  });

  it('accepts a scene sitting exactly on the cap', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB, MAX_PERSISTED_ELEMENTS } = await loadModule();
    const atCap = Array.from({ length: MAX_PERSISTED_ELEMENTS }, (_, i) => ({ id: `e${i}` }));

    expect(await saveCanvasToIndexedDB('room-1', atCap as DriplElement[])).toBe(true);
    expect(fake.records.get('room-1')!.elements).toHaveLength(MAX_PERSISTED_ELEMENTS);
  });

  it('reports failure instead of throwing when the write is rejected', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();
    fake.db.put.mockRejectedValueOnce(new Error('QuotaExceededError'));

    const saved = await saveCanvasToIndexedDB('room-1', [element('a')]);

    expect(saved).toBe(false);
  });

  it('does not report success before the write commits', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB } = await loadModule();
    let commit: () => void = () => {};
    fake.db.put.mockImplementationOnce(() => new Promise<void>(resolve => (commit = resolve)));

    let settled: boolean | null = null;
    const saving = saveCanvasToIndexedDB('room-1', [element('a')]).then(result => {
      settled = result;
      return result;
    });

    await flushMicrotasks();
    expect(settled).toBeNull();

    commit();
    await expect(saving).resolves.toBe(true);
  });

  it('reports failure, not an exception, when the database cannot be opened', async () => {
    useFakeDb({ openRejects: true });
    const { saveCanvasToIndexedDB } = await loadModule();

    await expect(saveCanvasToIndexedDB('room-1', [element('a')])).resolves.toBe(false);
  });

  it('retries a failed open instead of caching the rejection forever', async () => {
    const fake = useFakeDb({ openRejects: true });
    const { saveCanvasToIndexedDB } = await loadModule();

    expect(await saveCanvasToIndexedDB('room-1', [element('a')])).toBe(false);
    expect(openDB).toHaveBeenCalledTimes(1);

    fake.db.createObjectStore.mockClear();
    openDB.mockImplementation(async (_n: string, _v: number, opts?: { upgrade?: unknown }) => {
      const upgrade = opts?.upgrade as ((db: FakeDb) => void) | undefined;
      upgrade?.(fake.db);
      return fake.db;
    });

    expect(await saveCanvasToIndexedDB('room-1', [element('a')])).toBe(true);
    expect(openDB).toHaveBeenCalledTimes(2);
    expect(fake.records.size).toBe(1);
  });
});

describe('loadCanvasFromIndexedDB', () => {
  it('reads the scene back whole and in order', async () => {
    useFakeDb();
    const { saveCanvasToIndexedDB, loadCanvasFromIndexedDB } = await loadModule();
    await saveCanvasToIndexedDB('room-1', [element('a'), element('b'), element('c')]);

    const loaded = await loadCanvasFromIndexedDB('room-1');

    expect(loaded.map(e => e.id)).toEqual(['a', 'b', 'c']);
  });

  it('reads nothing for a room that was never saved', async () => {
    useFakeDb();
    const { loadCanvasFromIndexedDB } = await loadModule();

    expect(await loadCanvasFromIndexedDB('never-saved')).toEqual([]);
  });

  it('reads nothing from a record whose elements are not a list', async () => {
    const fake = useFakeDb();
    const { loadCanvasFromIndexedDB } = await loadModule();
    fake.records.set('broken', {
      roomId: 'broken',
      elements: 'corrupt' as unknown as DriplElement[],
      lastModified: 1,
    });

    expect(await loadCanvasFromIndexedDB('broken')).toEqual([]);
  });

  it('normalises what it reads, so a stale record cannot render blank', async () => {
    const fake = useFakeDb();
    const { loadCanvasFromIndexedDB } = await loadModule();
    fake.records.set('old', {
      roomId: 'old',
      elements: [{ id: 'legacy', type: 'rectangle' } as unknown as DriplElement],
      lastModified: 1,
    });

    expect((await loadCanvasFromIndexedDB('old'))[0]).toMatchObject({
      id: 'legacy',
      width: 100,
      height: 100,
      strokeColor: '#000000',
    });
  });

  it('bounds what it hands back from an oversized record', async () => {
    const fake = useFakeDb();
    const { loadCanvasFromIndexedDB, MAX_PERSISTED_ELEMENTS } = await loadModule();
    fake.records.set('huge', {
      roomId: 'huge',
      elements: Array.from({ length: MAX_PERSISTED_ELEMENTS + 10 }, (_, i) => ({
        id: `e${i}`,
      })) as DriplElement[],
      lastModified: 1,
    });

    expect(await loadCanvasFromIndexedDB('huge')).toHaveLength(MAX_PERSISTED_ELEMENTS);
  });

  it('reads under the same key the save wrote', async () => {
    useFakeDb();
    const { saveCanvasToIndexedDB, loadCanvasFromIndexedDB } = await loadModule();
    const longRoomId = 'r'.repeat(150);

    await saveCanvasToIndexedDB(longRoomId, [element('a')]);

    expect((await loadCanvasFromIndexedDB(longRoomId)).map(e => e.id)).toEqual(['a']);
  });

  it('reports failure instead of throwing when the read is rejected', async () => {
    const fake = useFakeDb();
    const { loadCanvasFromIndexedDB } = await loadModule();
    fake.db.get.mockRejectedValueOnce(new Error('UnknownError: storage unavailable'));

    await expect(loadCanvasFromIndexedDB('room-1')).resolves.toEqual([]);
  });
});

describe('clearCanvasFromIndexedDB', () => {
  it('removes the room so the next open falls through to the local copy', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB, loadCanvasFromIndexedDB, clearCanvasFromIndexedDB } =
      await loadModule();
    await saveCanvasToIndexedDB('room-1', [element('a')]);

    await clearCanvasFromIndexedDB('room-1');

    expect(fake.db.delete).toHaveBeenCalledWith('canvas-rooms', 'room-1');
    expect(await loadCanvasFromIndexedDB('room-1')).toEqual([]);
  });

  it('reports a failed delete to the caller instead of swallowing it', async () => {
    const fake = useFakeDb();
    const { clearCanvasFromIndexedDB } = await loadModule();
    const failure = new Error('delete failed');
    fake.db.delete.mockRejectedValueOnce(failure);

    await expect(clearCanvasFromIndexedDB('room-1')).rejects.toBe(failure);
  });

  it('clears a long room id under the same truncated key it was saved with', async () => {
    const fake = useFakeDb();
    const { saveCanvasToIndexedDB, loadCanvasFromIndexedDB, clearCanvasFromIndexedDB } =
      await loadModule();
    const longRoomId = 'r'.repeat(150);

    await saveCanvasToIndexedDB(longRoomId, [element('a')]);
    expect((await loadCanvasFromIndexedDB(longRoomId)).map(e => e.id)).toEqual(['a']);

    await clearCanvasFromIndexedDB(longRoomId);

    expect(fake.db.delete).toHaveBeenCalledWith('canvas-rooms', longRoomId.slice(0, 100));
    expect(await loadCanvasFromIndexedDB(longRoomId)).toEqual([]);
  });
});

describe('getAllCanvasRooms', () => {
  it('lists every stored room', async () => {
    useFakeDb();
    const { saveCanvasToIndexedDB, getAllCanvasRooms } = await loadModule();
    await saveCanvasToIndexedDB('room-1', [element('a')]);
    await saveCanvasToIndexedDB('room-2', [element('b')]);

    const rooms = await getAllCanvasRooms();

    expect(rooms.map(r => r.roomId).sort()).toEqual(['room-1', 'room-2']);
    expect(rooms.every(r => r.lastModified > 0)).toBe(true);
  });

  it('lists nothing rather than throwing when the enumeration fails', async () => {
    const fake = useFakeDb();
    const { getAllCanvasRooms } = await loadModule();
    fake.db.getAll.mockRejectedValueOnce(new Error('store unavailable'));

    await expect(getAllCanvasRooms()).resolves.toEqual([]);
  });
});
