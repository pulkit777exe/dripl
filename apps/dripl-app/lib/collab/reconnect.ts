// Twelve attempts span about four minutes with the 30 s cap below, which covers
// a Render Free cold start (~1 min) and short deploy overlaps without retrying forever.
export const MAX_RECONNECT_ATTEMPTS = 12;
export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

export function computeReconnectDelay(attempt: number, random: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** safeAttempt);
  return base * (0.5 + random() * 0.5);
}

export function shouldGiveUpReconnecting(attempt: number): boolean {
  return attempt >= MAX_RECONNECT_ATTEMPTS;
}
