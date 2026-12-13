import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

const loadLocalCanvasFromStorage = vi.fn();
const loadCanvasFromIndexedDB = vi.fn();

vi.mock('@/utils/localCanvasStorage', () => ({
  loadLocalCanvasFromStorage: () => loadLocalCanvasFromStorage(),
}));

vi.mock('@/lib/canvas-db', () => ({
  loadCanvasFromIndexedDB: (...args: unknown[]) => loadCanvasFromIndexedDB(...args),
}));

import { loadInitialScene, type LoadSceneOptions } from '@/lib/scene-loader';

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

beforeEach(() => {
  loadLocalCanvasFromStorage.mockReset().mockReturnValue({ elements: null, appState: null });
  loadCanvasFromIndexedDB.mockReset().mockResolvedValue([]);
});

describe('loadInitialScene: local', () => {
  it('returns the stored local copy with its elements normalised', async () => {
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('a'), element('b')],
      appState: null,
    });

    const scene = await loadInitialScene({ source: 'local' });

    expect(scene).toEqual({
      source: 'local',
      appState: null,
      elements: [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })],
    });
  });

  it('returns an empty scene rather than null when nothing is stored', async () => {
    const scene = await loadInitialScene({ source: 'local' });

    expect(scene).not.toBeNull();
    expect(scene!.elements).toEqual([]);
  });

  it('carries the stored app state through so theme and viewport come back', async () => {
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('a')],
      appState: { theme: 'dark', zoom: 2.5, panX: -40 },
    });

    const scene = await loadInitialScene({ source: 'local' });

    expect(scene!.appState).toEqual({ theme: 'dark', zoom: 2.5, panX: -40 });
  });

  it('normalises stored elements instead of handing the raw payload on', async () => {
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [{ id: 'legacy', type: 'rectangle' } as unknown as DriplElement],
      appState: null,
    });

    const scene = await loadInitialScene({ source: 'local' });

    expect(scene!.elements[0]).toMatchObject({
      id: 'legacy',
      width: 100,
      height: 100,
      strokeColor: '#000000',
    });
  });
});

describe('loadInitialScene: room', () => {
  it('reads the room scene out of the IndexedDB mirror', async () => {
    loadCanvasFromIndexedDB.mockResolvedValue([element('room-el')]);

    const scene = await loadInitialScene({ source: 'room', roomId: 'design-review' });

    expect(loadCanvasFromIndexedDB).toHaveBeenCalledWith('design-review');
    expect(scene).toMatchObject({ source: 'room', appState: null });
    expect(scene!.elements.map(e => e.id)).toEqual(['room-el']);
  });

  it('returns null when the mirror holds nothing for that room', async () => {
    loadCanvasFromIndexedDB.mockResolvedValue([]);

    expect(await loadInitialScene({ source: 'room', roomId: 'empty-room' })).toBeNull();
  });

  it('returns null when nothing in the mirror survives restoration', async () => {
    loadCanvasFromIndexedDB.mockResolvedValue([
      null,
      'not-an-element',
      42,
    ] as unknown as DriplElement[]);

    expect(await loadInitialScene({ source: 'room', roomId: 'corrupt-room' })).toBeNull();
  });

  it('claims no app state for a room scene, because the room owns the viewport', async () => {
    loadCanvasFromIndexedDB.mockResolvedValue([element('room-el')]);

    const scene = await loadInitialScene({ source: 'room', roomId: 'a-room' });

    expect(scene!.appState).toBeNull();
  });
});

describe('loadInitialScene: file', () => {
  it('reads a bare array payload', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: [element('from-array')],
    });

    expect(scene!.elements.map(e => e.id)).toEqual(['from-array']);
  });

  it('reads elements and app state out of an object payload', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: { elements: [element('from-object')], appState: { zoom: 3, panY: -12 } },
    });

    expect(scene!.elements.map(e => e.id)).toEqual(['from-object']);
    expect(scene!.appState).toEqual({ zoom: 3, panY: -12 });
  });

  it('returns null when there is no payload at all', async () => {
    expect(await loadInitialScene({ source: 'file', initialData: null })).toBeNull();
    expect(await loadInitialScene({ source: 'file', initialData: undefined })).toBeNull();
    expect(await loadInitialScene({ source: 'file', initialData: '' })).toBeNull();
  });

  it('returns an empty scene for an empty file, not null', async () => {
    const scene = await loadInitialScene({ source: 'file', initialData: [] });

    expect(scene).not.toBeNull();
    expect(scene!.elements).toEqual([]);
  });

  it('drops entries that are not objects and repairs the ones missing an id', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: [element('good'), null, 'nope', 7, { type: 'rectangle' }],
    });

    expect(scene!.elements).toHaveLength(2);
    expect(scene!.elements.map(e => e.id)).toContain('good');

    const repaired = scene!.elements.find(e => e.id !== 'good')!;
    expect(repaired.id).toEqual(expect.any(String));
    expect(repaired.id.length).toBeGreaterThan(0);
  });

  it('ignores an elements field that is not an array', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: { elements: 'not-an-array' },
    });

    expect(scene!.elements).toEqual([]);
  });

  it('ignores an app state that is not an object', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: { elements: [element('a')], appState: 'dark' },
    });

    expect(scene!.appState).toBeNull();
  });

  it('yields a null app state when the payload carries none', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: { elements: [element('a')] },
    });

    expect(scene!.appState).toBeNull();
  });

  it('yields an empty scene, not null, for a payload it cannot read', async () => {
    const scene = await loadInitialScene({
      source: 'file',
      initialData: { encrypted: true, version: 3 },
    });

    expect(scene).not.toBeNull();
    expect(scene!.elements).toEqual([]);
    expect(scene!.appState).toBeNull();
  });

  it('answers null for a source it does not recognise', async () => {
    const bogus = { source: 'realtime', roomId: 'x' } as unknown as LoadSceneOptions;

    expect(await loadInitialScene(bogus)).toBeNull();
  });
});
