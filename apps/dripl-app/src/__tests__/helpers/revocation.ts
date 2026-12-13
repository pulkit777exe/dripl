import { vi } from 'vitest';
import type { TokenVersionStore } from '@dripl/db';

export async function revocationExports(
  store: TokenVersionStore
): Promise<{ loadStoredTokenVersion: unknown; revokeIssuedTokens: unknown }> {
  const actual = await vi.importActual<typeof import('@dripl/db')>('@dripl/db');
  return {
    loadStoredTokenVersion: actual.tokenVersionReader(store),
    revokeIssuedTokens: actual.tokenRevoker(store),
  };
}
