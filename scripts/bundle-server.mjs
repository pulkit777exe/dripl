#!/usr/bin/env node
import { existsSync, rmSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { context } = require('esbuild');

const appDir = process.cwd();
const appName = basename(appDir);
const entryPoint = resolve(appDir, 'src/index.ts');
const outfile = resolve(appDir, 'dist/index.js');
const repoRoot = resolve(appDir, '..', '..');

const workspacePlugin = {
  name: 'dripl-workspace-source',
  setup(build) {
    build.onResolve({ filter: /^@dripl\// }, args => {
      const [, pkg, ...rest] = args.path.split('/');
      const subpath = rest.length > 0 ? rest.join('/') : 'index';
      const base = resolve(repoRoot, 'packages', pkg, 'src', subpath);
      const flat = `${base}.ts`;
      if (existsSync(flat)) return { path: flat };
      const index = resolve(base, 'index.ts');
      if (existsSync(index)) return { path: index };
      return { path: flat };
    });
  },
};

rmSync(resolve(appDir, 'dist'), { recursive: true, force: true });

const ctx = await context({
  entryPoints: [entryPoint],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  packages: 'external',
  plugins: [workspacePlugin],
  outfile,
  sourcemap: true,
  logLevel: 'warning',
});

await ctx.rebuild();
await ctx.dispose();

console.log(`bundled ${appName} -> dist/index.js`);
