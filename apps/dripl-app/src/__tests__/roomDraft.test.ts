import type { DriplElement } from '@dripl/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recoverRoomDraft, saveRoomDraft } from '@/lib/collab/roomDraft';

const scope = { roomId: 'my-room', userId: 'my-user' };
const shape = (id: string): DriplElement =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 50,
    height: 50,
    version: 1,
    versionNonce: 1,
  }) as DriplElement;

describe('room draft', () => {
  beforeEach(() => sessionStorage.clear());

  it('preserves independent changes without overwriting or deleting server edits', () => {
    const first = shape('first');
    const second = shape('second');
    const removed = shape('removed');
    const original = [first, second, removed];
    const desiredFirst = { ...first, x: 40, version: 3 };
    const desiredSecond = { ...second, y: 40, version: 3 };
    saveRoomDraft(scope, original, [desiredFirst, desiredSecond]);
    const serverSecond = { ...second, y: 20, version: 2 };
    const serverRemoved = { ...removed, x: 20, version: 2 };
    const peer = shape('peer');

    expect(recoverRoomDraft(scope, [first, serverSecond, serverRemoved, peer])).toEqual([
      expect.objectContaining(desiredFirst),
      serverSecond,
      serverRemoved,
      peer,
    ]);
    expect(recoverRoomDraft(scope, [serverSecond, serverRemoved, peer])).toBeNull();
  });

  it('declines corrupt storage without altering the canvas', () => {
    saveRoomDraft(scope, [], [shape('new')]);
    sessionStorage.setItem(Object.keys(sessionStorage)[0]!, '{"edits": [');
    expect(recoverRoomDraft(scope, [])).toBeUndefined();
  });

  it('expires room recovery entries and evicts older rooms in the same tab', () => {
    const now = vi.spyOn(Date, 'now');
    try {
      for (let i = 0; i < 7; i++) {
        now.mockReturnValue(1_000 + i);
        saveRoomDraft({ ...scope, roomId: `room-${i}` }, [], [shape('drawing')]);
      }
      expect(sessionStorage.length).toBe(4);
      expect(recoverRoomDraft({ ...scope, roomId: 'room-0' }, [])).toBeUndefined();
      expect(recoverRoomDraft({ ...scope, roomId: 'room-6' }, [])).toHaveLength(1);
      now.mockReturnValue(2_000 + 24 * 60 * 60 * 1_000);
      expect(recoverRoomDraft({ ...scope, roomId: 'room-6' }, [])).toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });
});
