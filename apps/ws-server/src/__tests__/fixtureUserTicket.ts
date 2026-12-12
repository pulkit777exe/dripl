import type { WsTicketPrincipal } from '../auth';

export function fixtureUserTicket(userId: string): Extract<WsTicketPrincipal, { kind: 'user' }> {
  return {
    kind: 'user',
    userId,
    tokenVersion: 0,
    sessionExpiresAt: Date.now() + 600_000,
  };
}
