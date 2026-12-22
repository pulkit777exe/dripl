// Idle policy for the collaboration socket.
//
// Render's Free web services sleep after 15 minutes without inbound traffic,
// and every WebSocket message (including the client's 15 s heartbeat) resets
// that timer. Keeping a socket open in a forgotten tab therefore keeps the
// server awake forever. The policy below lets the socket close itself once
// nothing is happening, and the hook reconnects on the next user activity.

/** Visible tab with no local or collaborator activity. */
export const IDLE_DISCONNECT_MS = 5 * 60_000;

/** Hidden tab: close quickly, the user is not looking at it. */
export const HIDDEN_DISCONNECT_MS = 60_000;

/** How often the idle deadline is checked. Local timer only, no network. */
export const IDLE_CHECK_INTERVAL_MS = 5_000;

export interface IdleClock {
  now: number;
  lastActivityAt: number;
  /** Timestamp the tab became hidden, or null while visible. */
  hiddenSince: number | null;
}

export function shouldDisconnectForIdle(clock: IdleClock): boolean {
  if (clock.hiddenSince !== null) {
    return clock.now - clock.hiddenSince >= HIDDEN_DISCONNECT_MS;
  }
  return clock.now - clock.lastActivityAt >= IDLE_DISCONNECT_MS;
}

/**
 * Server messages that merely answer the heartbeat do not count as activity;
 * counting them would make the idle timer unreachable while the socket is up.
 */
export function messageCountsAsActivity(type: string): boolean {
  return type !== 'pong';
}
