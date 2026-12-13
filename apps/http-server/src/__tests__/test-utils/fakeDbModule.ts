import { vi } from 'vitest';
import type { TokenVersionStore } from '@dripl/db';
import { fakeDb } from './fakePrisma';

export async function fakeDbModule(
  overrides: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const actual = await vi.importActual<typeof import('@dripl/db')>('@dripl/db');
  const store = fakeDb().db as unknown as TokenVersionStore;
  return {
    db: fakeDb().db,
    initializeDb: async () => fakeDb().db,
    loadStoredTokenVersion: actual.tokenVersionReader(store),
    revokeIssuedTokens: actual.tokenRevoker(store),
    ...overrides,
  };
}

export async function fakeRevocation(
  store: TokenVersionStore
): Promise<{ loadStoredTokenVersion: unknown; revokeIssuedTokens: unknown }> {
  const actual = await vi.importActual<typeof import('@dripl/db')>('@dripl/db');
  return {
    loadStoredTokenVersion: actual.tokenVersionReader(store),
    revokeIssuedTokens: actual.tokenRevoker(store),
  };
}
