import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const sharedRules = {
  'no-console': ['error', { allow: ['warn', 'error'] }],
  '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
  '@typescript-eslint/no-explicit-any': 'error',
};

const loggingBoundary = {
  files: ['**/logging.ts'],
  rules: { 'no-console': 'off' },
};

const nodeBrowserGlobals = {
  files: ['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
  languageOptions: {
    globals: {
      ...globals.es2022,
      ...globals.browser,
      ...globals.node,
    },
  },
};

const configDir = dirname(fileURLToPath(import.meta.url));

function findRepoRoot(startDir) {
  let dir = startDir;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `@dripl/eslint-config: no pnpm-workspace.yaml found above ${startDir}; ` +
          'cannot resolve the repository root for type-aware linting.'
      );
    }
    dir = parent;
  }
}

const repoRoot = findRepoRoot(configDir);

const typeAwareProjects = [
  'apps/dripl-app/tsconfig.eslint.json',
  'apps/http-server/tsconfig.eslint.json',
  'apps/ws-server/tsconfig.eslint.json',
  'packages/common/tsconfig.eslint.json',
  'packages/db/tsconfig.eslint.json',
  'packages/element/tsconfig.eslint.json',
  'packages/math/tsconfig.eslint.json',
  'packages/test-utils/tsconfig.eslint.json',
  'packages/utils/tsconfig.eslint.json',
  'tsconfig.eslint.json',
];

const typeCheckedRules = {
  files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      project: typeAwareProjects,
      tsconfigRootDir: repoRoot,
    },
  },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
  },
};

const base = tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  nodeBrowserGlobals,
  { rules: sharedRules },
  loggingBoundary,
  typeCheckedRules
);

export { base, sharedRules, repoRoot, typeAwareProjects };
export default base;
