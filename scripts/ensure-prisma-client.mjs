#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const clientEntry = resolve(repoRoot, 'packages/db/src/generated/client.ts');

if (existsSync(clientEntry)) {
  process.exit(0);
}

process.stderr.write('[db] Prisma client missing — generating (no database connection needed)\n');

const result = spawnSync('pnpm', ['--filter', '@dripl/db', 'db:generate'], {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.status !== 0) {
  process.stderr.write(
    '[db] prisma generate failed — run `pnpm db:generate` and check the error above\n'
  );
  process.exit(result.status ?? 1);
}

process.exit(0);
