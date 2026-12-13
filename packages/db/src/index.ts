import type { PrismaClient } from './generated/client';
import * as PrismaClientModule from './generated/client';
export type { Prisma } from './generated/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as PgModule from 'pg';
import { URL } from 'url';

export interface DbEnvironment {
  DATABASE_URL: string | undefined;
  NODE_ENV: string | undefined;
  DB_ALLOW_INSECURE_TLS: string | undefined;
  DB_POOL_SIZE: string | undefined;
}

export interface PoolConfig {
  connectionString: string;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: false | { rejectUnauthorized: false } | undefined;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
  max: number;
}

const LEGACY_SSL_MODES = new Set(['prefer', 'require', 'verify-ca']);

function normalizeLegacySslMode(dbUrl: string): string {
  const url = new URL(dbUrl);
  if (url.searchParams.get('uselibpqcompat') === 'true') return dbUrl;

  const mode = url.searchParams.get('sslmode')?.toLowerCase();
  if (!mode || !LEGACY_SSL_MODES.has(mode)) return dbUrl;

  url.searchParams.set('sslmode', 'verify-full');
  return url.toString();
}

export function buildPoolConfig(env: DbEnvironment): PoolConfig {
  const dbUrl = env.DATABASE_URL ?? '';

  if (!dbUrl) {
    throw new Error(
      'DATABASE_URL is not set. Make sure dotenv is loaded before using the db module.'
    );
  }

  const isLocalhost = dbUrl.includes('localhost');
  const shouldDisableSsl = isLocalhost && env.NODE_ENV !== 'production';
  const allowInsecureRemoteTls =
    env.NODE_ENV !== 'production' && env.DB_ALLOW_INSECURE_TLS === 'true';

  const normalizedDbUrl = normalizeLegacySslMode(dbUrl);
  const url = new URL(normalizedDbUrl);
  return {
    connectionString: normalizedDbUrl,
    host: url.hostname,
    port: parseInt(url.port) || 5432,
    user: url.username,
    password: url.password,
    database: url.pathname.replace('/', ''),
    ssl: shouldDisableSsl
      ? false
      : allowInsecureRemoteTls
        ? { rejectUnauthorized: false }
        : undefined,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    max: Math.max(1, parseInt(env.DB_POOL_SIZE || '20', 10) || 20),
  };
}

async function createPrismaClient(): Promise<PrismaClient> {
  const poolConfig = buildPoolConfig({
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    DB_ALLOW_INSECURE_TLS: process.env.DB_ALLOW_INSECURE_TLS,
    DB_POOL_SIZE: process.env.DB_POOL_SIZE,
  });

  const pool = new PgModule.Pool(poolConfig);

  pool.on('error', err => {
    console.error('[db] Pool error:', err);
  });

  const adapter = new PrismaPg(pool);
  return new PrismaClientModule.PrismaClient({
    adapter,
    log: process.env.DEBUG_PRISMA ? ['query', 'error', 'warn'] : ['error'],
  });
}

const globalForDb = globalThis as unknown as {
  __driplPrismaClient?: PrismaClient | null;
};

function currentClient(): PrismaClient | null {
  return globalForDb.__driplPrismaClient ?? null;
}

export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (prop === 'then') {
      return undefined;
    }
    const instance = currentClient();
    if (!instance) {
      throw new Error(
        'PrismaClient not initialized. This may be due to accessing db before dotenv is loaded or a connection issue. Make sure to load environment variables before using db operations.'
      );
    }
    return (instance as unknown as Record<string | symbol, unknown>)[prop];
  },
});

export async function initializeDb(): Promise<PrismaClient> {
  if (!currentClient()) {
    globalForDb.__driplPrismaClient = await createPrismaClient();
  }
  return currentClient() as PrismaClient;
}

export type TokenVersionReader = (userId: string) => Promise<number | null>;

export interface TokenVersionStore {
  user: {
    findUnique(args: {
      where: { id: string };
      select: { tokenVersion: true };
    }): Promise<{ tokenVersion: number } | null>;
    update(args: {
      where: { id: string };
      data: { tokenVersion: { increment: number } };
      select: { tokenVersion: true };
    }): Promise<{ tokenVersion: number }>;
  };
}

function asTokenVersionStore(client: PrismaClient): TokenVersionStore {
  return client as unknown as TokenVersionStore;
}

export function tokenVersionReader(client: TokenVersionStore): TokenVersionReader {
  return async userId => {
    const user = await client.user.findUnique({
      where: { id: userId },
      select: { tokenVersion: true },
    });
    return user?.tokenVersion ?? null;
  };
}

export function tokenRevoker(client: TokenVersionStore): (userId: string) => Promise<number> {
  return async userId => {
    const user = await client.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
    return user.tokenVersion;
  };
}

export const loadStoredTokenVersion: TokenVersionReader = tokenVersionReader(
  asTokenVersionStore(db)
);
export const revokeIssuedTokens = tokenRevoker(asTokenVersionStore(db));
