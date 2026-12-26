import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ENV_MODULE = path.join(APP_DIR, 'src/env.ts');

interface BootResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function bootEnv(overrides: Record<string, string | undefined>): Promise<BootResult> {
  const script = `import(${JSON.stringify(ENV_MODULE)}).then(m => {
    process.stdout.write('BOOTED ' + JSON.stringify({ wsPort: m.env.WS_PORT, hasInternal: Boolean(m.env.INTERNAL_SECRET) }));
  });`;
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '--eval', script],
      {
        cwd: APP_DIR,
        env: {
          ...process.env,
          DATABASE_URL: '',
          HTTP_SERVER_URL: '',
          WS_ROOM_OWNERSHIP: 'on',
          INTERNAL_SECRET: undefined,
          UPSTASH_REDIS_REST_URL: '',
          UPSTASH_REDIS_REST_TOKEN: '',
          SENTRY_DSN: '',
          FRONTEND_URL: '',
          NEXT_PUBLIC_APP_URL: '',
          NODE_ENV: 'test',
          ...overrides,
        },
      }
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return { code: failure.code ?? -1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' };
  }
}

describe('boot-time environment validation', () => {
  it('refuses to boot without a database URL', async () => {
    const result = await bootEnv({});
    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('BOOTED');
    expect(result.stderr).toContain('DATABASE_URL');
  }, 15000);

  it('refuses to boot without the internal secret it will call with', async () => {
    const result = await bootEnv({ DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/x' });
    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('BOOTED');
    expect(result.stderr).toContain('HTTP_SERVER_URL');
  }, 15000);

  it('boots without JWT_SECRET, because this service holds no signing key', async () => {
    const result = await bootEnv({
      DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/x',
      HTTP_SERVER_URL: 'http://127.0.0.1:3999',
      INTERNAL_SECRET: 'a-secret-long-enough-for-the-test',
      JWT_SECRET: undefined,
    });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('BOOTED');
  }, 15000);

  it('defaults the WebSocket port when none is configured', async () => {
    const result = await bootEnv({
      DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/x',
      HTTP_SERVER_URL: 'http://127.0.0.1:3999',
      WS_PORT: undefined,
    });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('"wsPort":"3001"');
  }, 15000);

  it('demands a 32-character internal secret in production', async () => {
    const result = await bootEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/x',
      HTTP_SERVER_URL: 'http://127.0.0.1:3999',
      INTERNAL_SECRET: 'too-short',
    });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('INTERNAL_SECRET');
  }, 15000);
});
