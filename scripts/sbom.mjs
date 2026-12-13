#!/usr/bin/env node
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function usage() {
  return [
    'Usage:',
    '  pnpm list --prod --json | node scripts/sbom.mjs --output sbom.json',
    '  node scripts/sbom.mjs --output sbom.json [--input <file>]',
  ].join('\n');
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage());
  process.exit(0);
}

function flagValue(name) {
  const i = args.indexOf(name);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : undefined;
}

const outputPath = flagValue('--output');
const inputPath = flagValue('--input');

function readStdin() {
  if (process.stdin.isTTY) return '';
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function collectFromPnpmListTree(node, into) {
  if (Array.isArray(node)) {
    for (const entry of node) collectFromPnpmListTree(entry, into);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const group = node[key];
    if (!group || typeof group !== 'object') continue;
    if (Array.isArray(group)) {
      for (const dep of group) {
        if (dep && typeof dep === 'object' && dep.name && dep.version) {
          into.push({ name: String(dep.name), version: String(dep.version) });
          collectFromPnpmListTree(dep, into);
        }
      }
    } else {
      for (const [name, dep] of Object.entries(group)) {
        if (dep && typeof dep === 'object' && dep.version) {
          into.push({ name, version: String(dep.version) });
          collectFromPnpmListTree(dep, into);
        }
      }
    }
  }
}

function collectFromLicensesMap(node, into) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  let seen = false;
  for (const entries of Object.values(node)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || !entry.name) continue;
      const versions = Array.isArray(entry.versions) ? entry.versions : [];
      if (versions.length === 0 && entry.version) versions.push(entry.version);
      for (const version of versions) {
        into.push({ name: String(entry.name), version: String(version) });
        seen = true;
      }
    }
  }
  return seen;
}

function collectComponents(parsed) {
  const found = [];
  if (Array.isArray(parsed)) {
    collectFromPnpmListTree(parsed, found);
  } else if (!collectFromLicensesMap(parsed, found)) {
    collectFromPnpmListTree(parsed, found);
  }
  return found;
}

function licensesFallback() {
  const raw = execSync('pnpm licenses list --prod --json', {
    encoding: 'utf8',
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
  return collectComponents(JSON.parse(raw));
}

let rawInput = '';
if (inputPath) {
  rawInput = readFileSync(resolve(repoRoot, inputPath), 'utf8');
} else {
  rawInput = readStdin().trim();
}

let found = [];
if (rawInput) {
  if (inputPath) {
    found = collectComponents(JSON.parse(rawInput));
  } else {
    try {
      found = collectComponents(JSON.parse(rawInput));
    } catch {
      console.error(
        'sbom: piped input is not valid JSON, falling back to `pnpm licenses list --prod --json`'
      );
      found = [];
    }
  }
}

if (found.length === 0 && !inputPath) {
  console.error(
    'sbom: piped input yielded no components, falling back to `pnpm licenses list --prod --json`'
  );
  try {
    found = licensesFallback();
  } catch (error) {
    console.error(`sbom: fallback failed (${error.message.split('\n')[0]}); is pnpm on PATH?`);
    process.exit(1);
  }
}

if (found.length === 0) {
  console.error('sbom: no production components found; refusing to emit an empty SBOM');
  process.exit(1);
}

const deduped = [...new Map(found.map(d => [`${d.name}@${d.version}`, d])).values()].sort((a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1
);

let rootName = 'dripl';
let rootVersion = '0.0.0';
try {
  const rootPkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8'));
  if (rootPkg.name) rootName = String(rootPkg.name);
  if (rootPkg.version) rootVersion = String(rootPkg.version);
} catch {}

const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: { name: rootName, version: rootVersion },
  },
  components: deduped.map(d => ({
    name: d.name,
    version: d.version,
    purl: `pkg:npm/${encodeURIComponent(d.name)}@${encodeURIComponent(d.version)}`,
  })),
};

const text = `${JSON.stringify(bom, null, 2)}\n`;
if (outputPath) {
  const resolved = resolve(repoRoot, outputPath);
  writeFileSync(resolved, text);
  console.error(`sbom: ${bom.components.length} components -> ${resolved}`);
} else {
  process.stdout.write(text);
}
