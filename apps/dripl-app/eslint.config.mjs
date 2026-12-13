import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import { base, sharedRules } from '@dripl/eslint-config';

const reactCompilerLintsPendingMigration = {
  'react-hooks/exhaustive-deps': 'off',
  'react-hooks/preserve-manual-memoization': 'off',
  'react-hooks/purity': 'off',
  'react-hooks/refs': 'off',
  'react-hooks/set-state-in-effect': 'off',
};

export default defineConfig([
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'node_modules/**']),
  ...nextVitals,
  ...nextTs,
  ...base,
  { rules: reactCompilerLintsPendingMigration },
  { rules: sharedRules },
]);
