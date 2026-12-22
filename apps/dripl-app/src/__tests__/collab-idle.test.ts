import { describe, expect, it } from 'vitest';
import {
  HIDDEN_DISCONNECT_MS,
  IDLE_DISCONNECT_MS,
  messageCountsAsActivity,
  shouldDisconnectForIdle,
} from '@/lib/collab/idle';

describe('shouldDisconnectForIdle', () => {
  it('keeps a visible tab connected until the idle window elapses', () => {
    const lastActivityAt = 1_000;
    expect(
      shouldDisconnectForIdle({
        now: lastActivityAt + IDLE_DISCONNECT_MS - 1,
        lastActivityAt,
        hiddenSince: null,
      })
    ).toBe(false);
    expect(
      shouldDisconnectForIdle({
        now: lastActivityAt + IDLE_DISCONNECT_MS,
        lastActivityAt,
        hiddenSince: null,
      })
    ).toBe(true);
  });

  it('uses the shorter hidden window regardless of recent activity', () => {
    const hiddenSince = 5_000;
    expect(
      shouldDisconnectForIdle({
        now: hiddenSince + HIDDEN_DISCONNECT_MS - 1,
        lastActivityAt: hiddenSince + HIDDEN_DISCONNECT_MS - 2,
        hiddenSince,
      })
    ).toBe(false);
    expect(
      shouldDisconnectForIdle({
        now: hiddenSince + HIDDEN_DISCONNECT_MS,
        lastActivityAt: hiddenSince + HIDDEN_DISCONNECT_MS,
        hiddenSince,
      })
    ).toBe(true);
  });
});

describe('messageCountsAsActivity', () => {
  it('ignores heartbeat pongs but counts real collaboration traffic', () => {
    expect(messageCountsAsActivity('pong')).toBe(false);
    expect(messageCountsAsActivity('cursor_move')).toBe(true);
    expect(messageCountsAsActivity('scene-delta')).toBe(true);
    expect(messageCountsAsActivity('sync_room_state')).toBe(true);
  });
});
