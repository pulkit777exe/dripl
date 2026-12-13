import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dbMock = vi.hoisted(() => ({
  file: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
  canvasRoom: { findUnique: vi.fn(), updateManyAndReturn: vi.fn() },
}));

vi.mock('@dripl/db', () => ({ db: dbMock }));

import { MAX_SCENE_ELEMENTS } from '@dripl/common';
import { getOrCreateRoom, rooms, saveTimeouts } from '../rooms';
import { applyRemoteSceneMessage } from '../sceneCommit';
import { deleteWithTombstone } from '../tombstones';
import type { DriplElement } from '@dripl/common';
import type { RoomState } from '../types';

const el = (id: string, version = 1): Record<string, unknown> => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 100,
  height: 80,
  version,
  versionNonce: version,
});

function ids(room: RoomState): string[] {
  return [...room.elements.keys()].sort();
}

describe('applyRemoteSceneMessage', () => {
  beforeEach(() => {
    rooms.clear();
    saveTimeouts.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    for (const timeout of saveTimeouts.values()) clearTimeout(timeout);
    saveTimeouts.clear();
  });

  it('ignores message types it does not relay and leaves the room clean', () => {
    const room = getOrCreateRoom('remote-unknown');
    expect(applyRemoteSceneMessage(room, { type: 'user-join', roomId: 'remote-unknown' })).toEqual({
      changed: false,
    });
    expect(room.dirty).toBe(false);
    expect(room.mutationVersion).toBe(0);
    expect(saveTimeouts.has('remote-unknown')).toBe(false);
  });

  it('drops a malformed remote add rather than storing it', () => {
    const room = getOrCreateRoom('remote-bad');
    expect(applyRemoteSceneMessage(room, { type: 'add_element', element: { nope: true } })).toEqual({
      changed: false,
    });
    expect(room.elements.size).toBe(0);
    expect(room.dirty).toBe(false);
  });

  it('rejects a remote add with no element at all', () => {
    const room = getOrCreateRoom('remote-empty');
    expect(applyRemoteSceneMessage(room, { type: 'add_element' })).toEqual({ changed: false });
    expect(room.dirty).toBe(false);
  });

  it('drops a remote add that would exceed scene capacity', () => {
    const room = getOrCreateRoom('remote-cap');
    for (let i = 0; i < MAX_SCENE_ELEMENTS; i++) {
      room.elements.set(`full-${i}`, el(`full-${i}`) as unknown as DriplElement);
    }
    expect(
      applyRemoteSceneMessage(room, { type: 'add_element', element: el('one-too-many') })
    ).toEqual({ changed: false });
    expect(room.elements.has('one-too-many')).toBe(false);
    expect(room.dirty).toBe(false);
  });

  it('treats a delete of an id this room never had as a no-op', () => {
    const room = getOrCreateRoom('remote-del-missing');
    expect(applyRemoteSceneMessage(room, { type: 'delete_element', elementId: 'ghost' })).toEqual({
      changed: false,
    });
    expect(room.tombstones.has('ghost')).toBe(false);
    expect(room.dirty).toBe(false);
  });

  it('ignores a delete whose elementId is not a string', () => {
    const room = getOrCreateRoom('remote-del-junk');
    room.elements.set('x', el('x') as unknown as DriplElement);
    expect(applyRemoteSceneMessage(room, { type: 'delete_element', elementId: 42 })).toEqual({
      changed: false,
    });
    expect(room.elements.has('x')).toBe(true);
  });

  it('applies a remote element-update batch and marks the room for save', () => {
    const room = getOrCreateRoom('remote-batch');
    const applied = applyRemoteSceneMessage(room, {
      type: 'element-update',
      elements: [el('a'), el('b')],
    });
    expect(applied.changed).toBe(true);
    expect(applied.delta).toEqual({
      type: 'scene-delta',
      updated: [expect.objectContaining(el('a')), expect.objectContaining(el('b'))],
    });
    expect(ids(room)).toEqual(['a', 'b']);
    expect(room.dirty).toBe(true);
    expect(room.mutationVersion).toBe(1);
    expect(saveTimeouts.has('remote-batch')).toBe(true);
  });

  it('falls back to the singleton form of element-update', () => {
    const room = getOrCreateRoom('remote-batch-single');
    const result = applyRemoteSceneMessage(room, { type: 'element-update', element: el('solo') });
    expect(result.changed).toBe(true);
    expect(result.delta).toEqual({
      type: 'scene-delta',
      updated: [expect.objectContaining({ ...el('solo'), angle: 0 })],
    });
    expect(ids(room)).toEqual(['solo']);
  });

  it('applies a remote scene-update as additions, never as a replacement', () => {
    const room = getOrCreateRoom('remote-scene-update');
    room.elements.set('existing', el('existing', 5) as unknown as DriplElement);
    const result = applyRemoteSceneMessage(room, { type: 'scene-update', elements: [el('fresh')] });
    expect(result.changed).toBe(true);
    expect(result.delta).toEqual({
      type: 'scene-delta',
      added: [expect.objectContaining(el('fresh'))],
    });
    expect(ids(room)).toEqual(['existing', 'fresh']);
  });

  it('applies a stale remote delta element through the freshness fence only', () => {
    const room = getOrCreateRoom('remote-fence');
    room.elements.set('a', el('a', 7) as unknown as DriplElement);
    expect(
      applyRemoteSceneMessage(room, {
        type: 'scene-delta',
        added: [el('a', 2)],
        updated: [el('a', 1)],
      })
    ).toEqual({ changed: false });
    expect(room.elements.get('a')?.version).toBe(7);
    expect(room.dirty).toBe(false);
  });

  it('does not resurrect an element a peer deleted on itself', () => {
    const room = getOrCreateRoom('remote-tomb');
    room.elements.set('x', el('x', 2) as unknown as DriplElement);
    deleteWithTombstone(room, 'x');
    expect(applyRemoteSceneMessage(room, { type: 'add_element', element: el('x', 2) })).toEqual({
      changed: false,
    });
    expect(room.elements.has('x')).toBe(false);
    expect(room.dirty).toBe(false);
  });

  it('rejects an over-capacity remote delta whole, without applying its deletes', () => {
    const room = getOrCreateRoom('remote-delta-cap');
    for (let i = 0; i < MAX_SCENE_ELEMENTS; i++) {
      room.elements.set(`full-${i}`, el(`full-${i}`) as unknown as DriplElement);
    }
    expect(
      applyRemoteSceneMessage(room, {
        type: 'scene-delta',
        added: [el('brand-new')],
        deleted: ['full-0'],
      })
    ).toEqual({ changed: false });
    expect(room.elements.has('brand-new')).toBe(false);
    expect(room.elements.has('full-0')).toBe(true);
    expect(room.dirty).toBe(false);
  });

  it('counts added and updated together against capacity', () => {
    const room = getOrCreateRoom('remote-delta-cap-2');
    for (let i = 0; i < MAX_SCENE_ELEMENTS - 1; i++) {
      room.elements.set(`full-${i}`, el(`full-${i}`) as unknown as DriplElement);
    }
    expect(
      applyRemoteSceneMessage(room, {
        type: 'scene-delta',
        added: [el('n1')],
        updated: [el('n2')],
      })
    ).toEqual({ changed: false });
    expect(room.dirty).toBe(false);
  });

  it('applies a remote delete as a versioned tombstone, not a bare map delete', () => {
    const room = getOrCreateRoom('remote-delta-del');
    room.elements.set('x', el('x', 3) as unknown as DriplElement);
    const result = applyRemoteSceneMessage(room, { type: 'scene-delta', deleted: ['x'] });
    expect(result.changed).toBe(true);
    expect(result.delta).toEqual({ type: 'scene-delta', deleted: ['x'] });
    expect(room.elements.has('x')).toBe(false);
    expect(room.tombstones.get('x')?.version).toBe(4);
    expect(room.dirty).toBe(true);
  });

  it('ignores a remote delta that names nothing to change', () => {
    const room = getOrCreateRoom('remote-delta-empty');
    expect(
      applyRemoteSceneMessage(room, { type: 'scene-delta', deleted: ['never-existed'] })
    ).toEqual({ changed: false });
    expect(room.tombstones.size).toBe(0);
    expect(room.dirty).toBe(false);
  });

  it('survives non-array fields where the protocol expects arrays', () => {
    const room = getOrCreateRoom('remote-junk-fields');
    expect(applyRemoteSceneMessage(room, { type: 'scene-update', elements: 'nope' })).toEqual({
      changed: false,
    });
    expect(
      applyRemoteSceneMessage(room, {
        type: 'scene-delta',
        added: 'nope',
        updated: { nope: true },
        deleted: [null, 7, {}],
      })
    ).toEqual({ changed: false });
    expect(room.dirty).toBe(false);
  });
});
