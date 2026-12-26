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
    process.stdout.write('BOOTED ' + JSON.stringify({ hasBff: Boolean(m.env.BFF_CLIENT_SECRET) }));
  });`;
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '--eval', script],
      {
        cwd: APP_DIR,
        env: {
          ...process.env,
          DATABASE_URL: 'postgres://x:y@127.0.0.1:5432/x',
          JWT_SECRET: 'a'.repeat(32),
          INTERNAL_SECRET: 'b'.repeat(32),
          GOOGLE_CLIENT_ID: 'google-client-id',
          GOOGLE_CLIENT_SECRET: 'google-client-secret',
          FRONTEND_URL: 'https://app.example.com',
          NEXT_PUBLIC_APP_URL: 'https://app.example.com',
          BFF_CLIENT_SECRET: 'c'.repeat(32),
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

describe('http-server env validation', () => {
  it('refuses to boot in production when BFF_CLIENT_SECRET is missing', async () => {
    const result = await bootEnv({ NODE_ENV: 'production', BFF_CLIENT_SECRET: undefined });
    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('BOOTED');
    expect(result.stderr).toContain('BFF_CLIENT_SECRET');
  }, 15000);

  it('refuses to boot in production when BFF_CLIENT_SECRET is empty', async () => {
    const result = await bootEnv({ NODE_ENV: 'production', BFF_CLIENT_SECRET: '' });
    expect(result.code).toBe(1);
    expect(result.stdout).not.toContain('BOOTED');
    expect(result.stderr).toContain('BFF_CLIENT_SECRET');
  }, 15000);

  it('boots in development when BFF_CLIENT_SECRET is missing', async () => {
    const result = await bootEnv({ NODE_ENV: 'development', BFF_CLIENT_SECRET: undefined });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('BOOTED');
  }, 15000);
});
