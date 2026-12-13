import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function readWebpGeometry(bytes: Buffer) {
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

  expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8);

  const chunkType = bytes.subarray(12, 16).toString('ascii');
  expect(chunkType).toBe('VP8 ');

  const startCode = bytes.subarray(23, 26);
  expect([...startCode]).toEqual([0x9d, 0x01, 0x2a]);

  const width = bytes.readUInt16LE(26) & 0x3fff;
  const height = bytes.readUInt16LE(28) & 0x3fff;

  expect(bytes.includes(Buffer.from('ALPH', 'ascii'))).toBe(false);

  return { chunkType, width, height };
}

const APP_ROOT = join(__dirname, '..', '..');
const PUBLIC_DIR = join(APP_ROOT, 'public');

const USAGES = [
  { file: join(APP_ROOT, 'app', 'page.tsx'), label: 'app/page.tsx' },
  { file: join(APP_ROOT, 'components', 'auth', 'AuthShell.tsx'), label: 'AuthShell.tsx' },
  {
    file: join(APP_ROOT, 'components', 'dashboard', 'DashboardSidebar.tsx'),
    label: 'DashboardSidebar.tsx',
  },
];

function mapleAttributes(source: string) {
  const start = source.indexOf('src="/maple.webp"');
  expect(start).toBeGreaterThanOrEqual(0);
  return source
    .slice(start, source.indexOf('/>', start))
    .split('\n')
    .filter(line => !line.trim().startsWith('//'))
    .join('\n');
}

describe('maple brand asset', () => {
  it('ships a pre-optimized webp and no longer ships the 1.7MB png', () => {
    const files = readdirSync(PUBLIC_DIR);

    expect(files).toContain('maple.webp');
    expect(files).not.toContain('maple.png');

    const webpBytes = statSync(join(PUBLIC_DIR, 'maple.webp')).size;
    expect(webpBytes).toBeLessThan(400 * 1024);
    const header = readFileSync(join(PUBLIC_DIR, 'maple.webp')).subarray(0, 12);
    expect(header.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(header.subarray(8, 12).toString('ascii')).toBe('WEBP');
  });

  it.each(USAGES)('$label points at the webp and opts out of the optimizer', ({ file }) => {
    const source = readFileSync(file, 'utf-8');

    expect(source).not.toContain('maple.png');
    const mapleBlock = mapleAttributes(source);
    expect(mapleBlock).toMatch(/\bunoptimized(?=\s|$)/);
    expect(mapleBlock).not.toContain('_next/image');
  });

  it('loads the desktop auth artwork lazily', () => {
    const source = readFileSync(USAGES[1]!.file, 'utf-8');
    const artwork = mapleAttributes(source);
    expect(source).toMatch(/<aside className="[^"]*\bhidden\b[^"]*\blg:block\b/);
    expect(artwork).toContain('loading="lazy"');
    expect(artwork).not.toMatch(/\b(?:priority|preload)\b/);
  });

  it('preserves the layout contract at every usage site', () => {
    const [page, authShell, sidebar] = USAGES.map(u =>
      mapleAttributes(readFileSync(u.file, 'utf-8'))
    );

    expect(page).toContain('sizes="52vw"');
    expect(authShell).toContain('sizes="50vw"');
    for (const source of [page, authShell]) {
      expect(source).toContain('object-cover');
      expect(source).toContain('pointer-events-none');
      expect(source).toContain('alt=""');
    }

    expect(page).toContain('opacity-30 mix-blend-multiply pointer-events-none');

    expect(sidebar).toContain('sizes="32px"');
    expect(sidebar).toContain('object-contain p-1');
    expect(sidebar).toContain('alt="Workspace icon"');
  });

  it('the webp is a well-formed, opaque container at the original 3:2 geometry', () => {
    const source = readFileSync(join(PUBLIC_DIR, 'maple.webp'));

    const { width, height } = readWebpGeometry(source);

    expect({ width, height }).toEqual({ width: 1200, height: 800 });
    expect(width / height).toBeCloseTo(1.5, 2);
  });

  it('no source file anywhere in the app references the removed png', () => {
    const offenders: string[] = [];

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.next') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (
          entry.name !== 'mapleAsset.test.ts' &&
          /\.(ts|tsx|js|jsx|css|json|webmanifest)$/.test(entry.name)
        ) {
          if (readFileSync(full, 'utf-8').includes('maple.png')) offenders.push(full);
        }
      }
    };
    walk(APP_ROOT);

    expect(offenders).toEqual([]);
  });
});
