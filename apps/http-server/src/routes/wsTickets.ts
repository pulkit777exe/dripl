import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { Redis } from '@upstash/redis';
import { timingSafeEqualString } from '@dripl/utils';
import { loadStoredTokenVersion } from '@dripl/db';
import { authMiddleware, type AuthenticatedRequest } from '../middlewares/authMiddleware';
import {
  CryptoIds,
  SystemClock,
  WS_TICKET_TTL_MS,
  createMemoryTicketStore,
  createRedisTicketStore,
  resolveTicketConfig,
  type TicketPrincipal,
  type TicketStorePort,
} from '../ports';

export type WsTicketPrincipal = TicketPrincipal;

type WsTicketEntry = { principal: WsTicketPrincipal; expiresAt: number };

const ticketEntries = new Map<string, WsTicketEntry>();
const memoryTicketStore = createMemoryTicketStore(SystemClock, CryptoIds, {
  entries: ticketEntries,
});

function createTicketStorePort(): TicketStorePort {
  const config = resolveTicketConfig(process.env);
  if (config.kind === 'redis') {
    try {
      return createRedisTicketStore(
        new Redis({ url: config.url, token: config.token }),
        SystemClock,
        CryptoIds
      );
    } catch {
      return memoryTicketStore;
    }
  }
  return memoryTicketStore;
}

const ticketStorePort: TicketStorePort = createTicketStorePort();

export const wsTicketStore: Map<string, WsTicketEntry> = ticketEntries;

export function issueWsTicket(principal: WsTicketPrincipal): string {
  return memoryTicketStore.issueSync(principal, WS_TICKET_TTL_MS);
}

export function issueTicket(principal: WsTicketPrincipal): Promise<string> {
  return ticketStorePort.issue(principal, WS_TICKET_TTL_MS);
}

const wsTicketCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ticket, data] of wsTicketStore.entries()) {
    if (data.expiresAt < now) wsTicketStore.delete(ticket);
  }
}, 60_000);
wsTicketCleanup.unref();

const wsTicketRouter: Router = Router();

wsTicketRouter.post('/ws-ticket', authMiddleware, async (req: AuthenticatedRequest, res) => {
  const session = req.session;
  if (!session || session.expiresAt <= Date.now()) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const ticket = await issueTicket({
    kind: 'user',
    userId: session.userId,
    tokenVersion: session.tokenVersion,
    sessionExpiresAt: session.expiresAt,
  });
  res.json({ ticket });
});

export { wsTicketRouter };

const validateTicketSchema = z.object({
  ticket: z.string().min(1).max(512),
});

export async function redeemTicket(ticket: string): Promise<WsTicketPrincipal | null> {
  const principal = await ticketStorePort.consume(ticket);
  if (principal?.kind !== 'user') return principal;
  const { userId, tokenVersion, sessionExpiresAt } = principal;
  if (
    !Number.isSafeInteger(tokenVersion) ||
    tokenVersion < 0 ||
    !Number.isSafeInteger(sessionExpiresAt) ||
    sessionExpiresAt <= Date.now()
  ) {
    return null;
  }
  const storedVersion = await loadStoredTokenVersion(userId);
  return storedVersion === tokenVersion && sessionExpiresAt > Date.now() ? principal : null;
}

export function createInternalRouter(): Router {
  const internalRouter = Router();

  function requireInternalSecret(req: Request, res: Response, next: NextFunction): void {
    const expectedSecret = process.env.INTERNAL_SECRET;
    const providedSecret = req.get('x-internal-secret');
    if (
      !expectedSecret ||
      !providedSecret ||
      !timingSafeEqualString(expectedSecret, providedSecret)
    ) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  }

  internalRouter.post('/validate-ticket', requireInternalSecret, async (req, res) => {
    const parsed = validateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ticket is required' });
      return;
    }
    const principal = await redeemTicket(parsed.data.ticket);
    if (!principal) {
      res.status(401).json({ error: 'Invalid or expired ticket' });
      return;
    }
    res.json(principal);
  });

  return internalRouter;
}
