import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { db, initializeDb } from './index';

beforeAll(() => {
  process.env.DATABASE_URL ??= 'postgresql://dripl:dripl@127.0.0.1:1/dripl?schema=public';
});

afterEach(() => {
  const holder = globalThis as unknown as { __driplPrismaClient?: unknown };
  delete holder.__driplPrismaClient;
});

describe('db client identity across module instances', () => {
  it('reports not-initialized before initializeDb is called', () => {
    expect(() => db.user).toThrow(/PrismaClient not initialized/);
  });

  it('serves the client to a second, freshly loaded instance of the module', async () => {
    await initializeDb();

    vi.resetModules();
    const second = (await import('./index')) as typeof import('./index');

    expect(() => second.db.user).not.toThrow();
    expect(typeof second.db.user.findMany).toBe('function');
  });

  it('does not build a second pool when two instances race to initialize', async () => {
    const first = initializeDb();
    vi.resetModules();
    const second = (await import('./index')) as typeof import('./index');
    const other = second.initializeDb();

    const [a, b] = await Promise.all([first, other]);
    expect(a).toBe(b);
  });

  it('returns the same instance on repeated initializeDb calls', async () => {
    const first = await initializeDb();
    const second = await initializeDb();
    expect(first).toBe(second);
  });
});
