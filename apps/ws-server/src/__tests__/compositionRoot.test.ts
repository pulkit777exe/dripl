import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  output: string;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const found = typeof address === 'object' && address ? address.port : 0;
      probe.close(() => resolve(found));
    });
  });
}

async function bootServer(overrides: Record<string, string | undefined>): Promise<RunResult> {
  const listenPort = await freePort();
  const script = `
    await import(${JSON.stringify(path.join(APP_DIR, 'src/index.ts'))});
    await new Promise(resolve => setTimeout(resolve, 1500));
    process.stdout.write('STILL_RUNNING');
  `;
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '--eval', script],
      {
        cwd: APP_DIR,
        timeout: 20_000,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          INTERNAL_SECRET: 'composition-root-internal-secret',
          HTTP_SERVER_URL: 'http://127.0.0.1:3999',
          FRONTEND_URL: 'http://localhost:3000',
          NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
          WS_PORT: String(listenPort),
          PORT: String(listenPort),
          UPSTASH_REDIS_REST_URL: '',
          UPSTASH_REDIS_REST_TOKEN: '',
          ...overrides,
        },
      }
    );
    return { code: 0, stdout, stderr, output: `${stdout}${stderr}` };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    const stdout = failure.stdout ?? '';
    const stderr = failure.stderr ?? '';
    return { code: failure.code ?? -1, stdout, stderr, output: `${stdout}${stderr}` };
  }
}

describe('composition root', () => {
  it('exits 1 when the database client cannot be constructed', async () => {
    const result = await bootServer({ DATABASE_URL: 'not-a-url' });
    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('STILL_RUNNING');
    expect(result.output).toContain('db_connection_failed');
    expect(result.output).not.toContain('websocket_server_started');
  }, 40_000);

  it('boots against a reachable-looking but refusing database, and serves', async () => {
    const result = await bootServer({ DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none' });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('STILL_RUNNING');
    expect(result.output).toContain('websocket_server_started');
    expect(result.output).not.toContain('db_connection_failed');
  }, 40_000);

  it('exits 1 rather than crashing bare when the port is already taken', async () => {
    const occupied = net.createServer();
    const taken = await new Promise<number>(resolve => {
      occupied.listen(0, '127.0.0.1', () => {
        const address = occupied.address();
        resolve(typeof address === 'object' && address ? address.port : 0);
      });
    });
    try {
      const result = await bootServer({
        DATABASE_URL: 'not-a-url',
        WS_PORT: String(taken),
        PORT: String(taken),
      });
      expect(result.code).toBe(1);
      expect(result.stdout).not.toContain('STILL_RUNNING');
      expect(result.output).not.toContain('websocket_server_started');
    } finally {
      await new Promise<void>(resolve => occupied.close(() => resolve()));
    }
  }, 40_000);

  it('boots with no Sentry DSN configured', async () => {
    const result = await bootServer({ DATABASE_URL: 'not-a-url', SENTRY_DSN: '' });
    expect(result.code).toBe(1);
    expect(result.output).toContain('db_connection_failed');
  }, 40_000);

  it('boots with a Sentry DSN configured', async () => {
    const result = await bootServer({
      DATABASE_URL: 'not-a-url',
      SENTRY_DSN: 'https://public@example.invalid/1',
    });
    expect(result.code).toBe(1);
    expect(result.output).toContain('db_connection_failed');
  }, 40_000);
});
