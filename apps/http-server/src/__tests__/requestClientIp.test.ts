import { BFF_CLIENT_HEADER, signBffClient } from '@dripl/utils/bff-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestClientIp } from '../lib/requestClientIp';

const secret = 'test-only-bff-secret';
const visitor = '2001:db8::1';
const proxy = '192.0.2.8';

function request(header?: string) {
  return { get: (name: string) => (name === BFF_CLIENT_HEADER ? header : undefined), ip: proxy };
}

afterEach(() => vi.unstubAllEnvs());

describe('API client IP behind the frontend', () => {
  it('uses a fresh signed visitor address', () => {
    vi.stubEnv('BFF_CLIENT_SECRET', secret);
    expect(requestClientIp(request(signBffClient(visitor, secret)))).toBe(visitor);
  });

  it('keeps the Express IP when the signed metadata cannot be trusted', () => {
    vi.stubEnv('BFF_CLIENT_SECRET', secret);
    const valid = signBffClient(visitor, secret)!;
    for (const header of [
      undefined,
      visitor,
      valid.replace(visitor, proxy),
      signBffClient(visitor, 'another-secret'),
      signBffClient(visitor, secret, Date.now() - 61_000),
      signBffClient(visitor, secret, Date.now() + 61_000),
    ]) {
      expect(requestClientIp(request(header))).toBe(proxy);
    }
    vi.stubEnv('BFF_CLIENT_SECRET', '');
    expect(requestClientIp(request(valid))).toBe(proxy);
  });
});
