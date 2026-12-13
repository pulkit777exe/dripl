import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

function findRepoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error('no pnpm-workspace.yaml found above this test file');
    dir = parent;
  }
}

const repoRoot = findRepoRoot();

const IGNORED_DIRS = new Set([
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
]);

function collectFiles(
  dir: string,
  accept: (name: string) => boolean,
  found: string[] = []
): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) collectFiles(join(dir, entry.name), accept, found);
    } else if (accept(entry.name)) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}

const posix = (abs: string): string => relative(repoRoot, abs).split(sep).join('/');

type Manifest = {
  name?: string;
  exports?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};

type RawConfig = {
  extends?: string | string[];
  compilerOptions?: {
    baseUrl?: string;
    paths?: Record<string, string[] | string>;
  };
};

const readManifest = (abs: string): Manifest => JSON.parse(readFileSync(abs, 'utf8')) as Manifest;

function readRawConfig(abs: string): RawConfig {
  const parsed = ts.parseConfigFileTextToJson(abs, readFileSync(abs, 'utf8'));
  if (parsed.error) {
    throw new Error(
      `${posix(abs)}: ${ts.flattenDiagnosticMessageText(parsed.error.messageText, ' ')}`
    );
  }
  return (parsed.config ?? {}) as RawConfig;
}

const manifestsByDir = new Map<string, Manifest>(
  collectFiles(repoRoot, name => name === 'package.json').map(abs => [
    dirname(abs),
    readManifest(abs),
  ])
);

const packageDirByName = new Map<string, string>();
for (const [dir, manifest] of manifestsByDir) {
  if (manifest.name) packageDirByName.set(manifest.name, dir);
}

const isLibraryPackage = (name: string): boolean =>
  dirname(packageDirByName.get(name) ?? '') === join(repoRoot, 'packages');

function specifierFor(packageName: string, exportKey: string): string | undefined {
  if (exportKey.includes('*')) return undefined;
  return exportKey === '.' ? packageName : `${packageName}/${exportKey.slice(2)}`;
}

function exportTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null) return undefined;
  const conditions = value as Record<string, unknown>;
  for (const condition of ['default', 'import', 'types'] as const) {
    const target = conditions[condition];
    if (typeof target === 'string') return target;
  }
  return undefined;
}

function sourceModuleFor(target: string | undefined): string | undefined {
  if (!target?.startsWith('./dist/')) return undefined;
  const withoutExtension = target.slice('./dist/'.length).replace(/\.d\.ts$|\.js$/, '');
  return `src/${withoutExtension}.ts`;
}

type ExportInfo = {
  packageName: string;
  exportKey: string;
  sourceRel: string | undefined;
};

const exportsIndex = new Map<string, ExportInfo>();
const exportsByPackage = new Map<string, string[]>();

for (const [dir, manifest] of manifestsByDir) {
  if (!manifest.name || !manifest.exports) continue;
  const specifiers: string[] = [];
  for (const [key, value] of Object.entries(manifest.exports)) {
    const specifier = specifierFor(manifest.name, key);
    if (!specifier) continue;
    specifiers.push(specifier);
    const sourceRel = sourceModuleFor(exportTarget(value));
    exportsIndex.set(specifier, {
      packageName: manifest.name,
      exportKey: key,
      sourceRel: sourceRel ? posix(resolve(dir, sourceRel)) : undefined,
    });
  }
  exportsByPackage.set(manifest.name, specifiers.sort());
}

function resolvePathsBase(configAbs: string, config: RawConfig, seen = new Set<string>()): string {
  const own = config.compilerOptions?.baseUrl;
  if (typeof own === 'string') return resolve(dirname(configAbs), own);
  const parents = typeof config.extends === 'string' ? [config.extends] : (config.extends ?? []);
  for (const parent of parents) {
    if (!parent.startsWith('.')) continue;
    const parentAbs = resolve(dirname(configAbs), parent);
    if (seen.has(parentAbs) || !existsSync(parentAbs)) continue;
    seen.add(parentAbs);
    return resolvePathsBase(parentAbs, readRawConfig(parentAbs), seen);
  }
  return dirname(configAbs);
}

type PathEntry = { specifier: string; targets: string[] };

type ScannedConfig = {
  abs: string;
  baseDir: string;
  entries: PathEntry[];
};

function scanConfig(abs: string): ScannedConfig | undefined {
  const config = readRawConfig(abs);
  const paths = config.compilerOptions?.paths;
  if (!paths) return undefined;
  const entries: PathEntry[] = [];
  for (const [specifier, value] of Object.entries(paths)) {
    if (!specifier.startsWith('@dripl/')) continue;
    entries.push({ specifier, targets: Array.isArray(value) ? value : [value] });
  }
  if (entries.length === 0) return undefined;
  return { abs, baseDir: resolvePathsBase(abs, config), entries };
}

const scannedConfigs: ScannedConfig[] = collectFiles(
  repoRoot,
  name => name.startsWith('tsconfig') && name.endsWith('.json')
)
  .map(scanConfig)
  .filter((config): config is ScannedConfig => config !== undefined)
  .sort((a, b) => posix(a.abs).localeCompare(posix(b.abs)));

const FULL_MAP_CONFIGS = new Set(['tsconfig.check.json', 'tsconfig.dev.json']);

function nearestManifest(dir: string): Manifest | undefined {
  for (let current = dir; ;) {
    const manifest = manifestsByDir.get(current);
    if (manifest) return manifest;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function libraryDependenciesOf(configAbs: string): string[] {
  const manifest = nearestManifest(dirname(configAbs));
  if (!manifest) return [];
  const declared = new Set<string>([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);
  return [...declared].filter(name => name.startsWith('@dripl/') && isLibraryPackage(name)).sort();
}

const driplImportPattern = /from '@dripl\/[^']*'/;

describe('tsconfig @dripl/* paths maps agree with package exports', () => {
  it('finds every workspace that imports @dripl/* and still has a map for it', () => {
    const workspaces = [...manifestsByDir.keys()]
      .filter(
        dir =>
          dirname(dir) === join(repoRoot, 'apps') || dirname(dir) === join(repoRoot, 'packages')
      )
      .sort();
    const importers = workspaces.filter(dir =>
      collectFiles(dir, name => name.endsWith('.ts') || name.endsWith('.tsx')).some(abs =>
        driplImportPattern.test(readFileSync(abs, 'utf8'))
      )
    );
    expect(importers.length).toBeGreaterThan(0);

    const mappedWorkspaces = new Set(scannedConfigs.map(config => dirname(config.abs)));
    const unmapped = importers.filter(dir => !mappedWorkspaces.has(dir)).map(posix);
    expect(
      unmapped,
      'these workspaces import @dripl/* but no tsconfig in them maps it to source'
    ).toEqual([]);
  });

  it('scans every tsconfig that hand-writes at least one @dripl/* key', () => {
    expect(scannedConfigs.length).toBeGreaterThanOrEqual(6);
    for (const config of scannedConfigs) {
      expect(
        config.entries.length,
        `${posix(config.abs)} was scanned with no entries`
      ).toBeGreaterThan(0);
    }
  });

  for (const config of scannedConfigs) {
    describe(posix(config.abs), () => {
      it('declares no @dripl/* key that no workspace package exports', () => {
        const phantoms = config.entries
          .map(entry => entry.specifier)
          .filter(specifier => !exportsIndex.has(specifier));
        expect(
          phantoms,
          `${posix(config.abs)}: a paths key that no package.json exports type-checks cleanly ` +
            'and then fails at bundle or runtime. Either add the export or delete the key.'
        ).toEqual([]);
      });

      it('points every @dripl/* key at a file that exists', () => {
        const missing: string[] = [];
        for (const entry of config.entries) {
          for (const target of entry.targets) {
            const abs = resolve(config.baseDir, target);
            if (!existsSync(abs)) {
              missing.push(`${entry.specifier} -> ${target} (resolved: ${posix(abs)})`);
            }
          }
        }
        expect(missing, `${posix(config.abs)}: mapped targets that are not on disk`).toEqual([]);
      });

      it('points every @dripl/* key at the module its package exports', () => {
        const wrong: string[] = [];
        for (const entry of config.entries) {
          const info = exportsIndex.get(entry.specifier);
          if (!info?.sourceRel) continue;
          const expected = resolve(repoRoot, info.sourceRel);
          if (!entry.targets.some(target => resolve(config.baseDir, target) === expected)) {
            wrong.push(
              `${entry.specifier} -> [${entry.targets.join(', ')}] but ${info.packageName} ` +
                `exports ${info.exportKey} from ${info.sourceRel}`
            );
          }
        }
        expect(
          wrong,
          `${posix(config.abs)}: entries that resolve to a real file but the wrong one`
        ).toEqual([]);
      });

      if (FULL_MAP_CONFIGS.has(basename(config.abs))) {
        it('maps every subpath of every workspace package it depends on', () => {
          const declared = new Set(config.entries.map(entry => entry.specifier));
          const missing: string[] = [];
          for (const packageName of libraryDependenciesOf(config.abs)) {
            for (const specifier of exportsByPackage.get(packageName) ?? []) {
              if (!declared.has(specifier)) missing.push(specifier);
            }
          }
          expect(
            missing,
            `${posix(config.abs)}: exports of a package this workspace depends on that have no ` +
              'paths entry. A partial map is the same hazard as a phantom one — it reads as ' +
              'coverage until something imports the subpath that was left out.'
          ).toEqual([]);
        });
      }
    });
  }
});
