import { randomBytes, randomUUID } from 'node:crypto';


export interface ClockPort {
  nowMs(): number;
  nowDate(): Date;
}

export const SystemClock: ClockPort = {
  nowMs: () => Date.now(),
  nowDate: () => new Date(),
};

export interface IdPort {
  uuid(): string;
  shareToken(): string;
}

export const CryptoIds: IdPort = {
  uuid: () => randomUUID(),
  shareToken: () => randomBytes(24).toString('base64url'),
};

export type TicketPrincipal =
  | { kind: 'user'; userId: string; tokenVersion: number; sessionExpiresAt: number }
  | { kind: 'share'; fileId: string; token: string; permission: 'view' | 'edit' };

export interface TicketEntry {
  principal: TicketPrincipal;
  expiresAt: number;
}

export interface TicketStorePort {
  issue(principal: TicketPrincipal, ttlMs: number): Promise<string>;
  consume(ticket: string): Promise<TicketPrincipal | null>;
}

export const WS_TICKET_TTL_MS = 30_000;
export const MAX_WS_TICKETS = 10_000;

export interface MemoryTicketStoreOptions {
  entries?: Map<string, TicketEntry>;
}

export interface MemoryTicketStore extends TicketStorePort {
  issueSync(principal: TicketPrincipal, ttlMs: number): string;
  consumeSync(ticket: string): TicketPrincipal | null;
}

export function createMemoryTicketStore(
  clock: ClockPort,
  ids: IdPort,
  options: MemoryTicketStoreOptions = {}
): MemoryTicketStore {
  const entries = options.entries ?? new Map<string, TicketEntry>();

  function issueSync(principal: TicketPrincipal, ttlMs: number): string {
    const ticket = ids.uuid();
    if (entries.size >= MAX_WS_TICKETS) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    entries.set(ticket, { principal, expiresAt: clock.nowMs() + ttlMs });
    return ticket;
  }

  function consumeSync(ticket: string): TicketPrincipal | null {
    const entry = entries.get(ticket);
    if (!entry || entry.expiresAt < clock.nowMs()) {
      entries.delete(ticket);
      return null;
    }
    entries.delete(ticket);
    return entry.principal;
  }

  return {
    issueSync,
    consumeSync,
    async issue(principal: TicketPrincipal, ttlMs: number): Promise<string> {
      return issueSync(principal, ttlMs);
    },
    async consume(ticket: string): Promise<TicketPrincipal | null> {
      return consumeSync(ticket);
    },
  };
}

export type TicketStoreConfig =
  | { kind: 'memory' }
  | { kind: 'redis'; url: string; token: string };

export function resolveTicketConfig(
  env: Record<string, string | undefined> = process.env
): TicketStoreConfig {
  const url = env.UPSTASH_REDIS_REST_URL?.trim();
  const token = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) return { kind: 'redis', url, token };
  return { kind: 'memory' };
}

export interface RedisTicketClient {
  set(key: string, value: string, opts: { nx: true; px: number }): Promise<'OK' | string | null>;
  eval<TArgs extends unknown[], TData>(
    script: string,
    keys: string[],
    args: TArgs
  ): Promise<TData>;
}

export interface RedisTicketStoreOptions {
  keyPrefix?: string;
  maxIssueAttempts?: number;
}

export const TICKET_KEY_PREFIX = 'dripl:ws-ticket:';

export const MAX_TICKET_ISSUE_ATTEMPTS = 3;

export const REDIS_TICKET_TTL_SLACK_MS = 1_000;

export const TICKET_CONSUME_LUA = `local raw = redis.call('GET', KEYS[1])
if not raw then
  return nil
end
local entry = cjson.decode(raw)
if entry.expiresAt < tonumber(ARGV[1]) then
  redis.call('DEL', KEYS[1])
  return nil
end
redis.call('DEL', KEYS[1])
return raw`;

export function createRedisTicketStore(
  client: RedisTicketClient,
  clock: ClockPort,
  ids: IdPort,
  options: RedisTicketStoreOptions = {}
): TicketStorePort {
  const prefix = options.keyPrefix ?? TICKET_KEY_PREFIX;
  const maxAttempts = options.maxIssueAttempts ?? MAX_TICKET_ISSUE_ATTEMPTS;

  async function issue(principal: TicketPrincipal, ttlMs: number): Promise<string> {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const ticket = ids.uuid();
      const value = JSON.stringify({ principal, expiresAt: clock.nowMs() + ttlMs });
      const result = await client.set(`${prefix}${ticket}`, value, {
        nx: true,
        px: ttlMs + REDIS_TICKET_TTL_SLACK_MS,
      });
      if (result === 'OK') return ticket;
      if (result !== null) {
        throw new Error(`ticket store rejected issue with an unexpected reply`);
      }
    }
    throw new Error(`ticket store could not mint a unique ticket in ${maxAttempts} attempts`);
  }

  async function consume(ticket: string): Promise<TicketPrincipal | null> {
    const raw = await client.eval<[string], string | null>(
      TICKET_CONSUME_LUA,
      [`${prefix}${ticket}`],
      [String(clock.nowMs())]
    );
    if (typeof raw !== 'string') return null;
    try {
      const entry = JSON.parse(raw) as { principal?: unknown; expiresAt?: unknown };
      if (!entry || typeof entry !== 'object') return null;
      if (typeof entry.expiresAt !== 'number') return null;
      if (!entry.principal || typeof entry.principal !== 'object') return null;
      return entry.principal as TicketPrincipal;
    } catch {
      return null;
    }
  }

  return { issue, consume };
}
