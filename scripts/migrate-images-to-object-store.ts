#!/usr/bin/env tsx
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ImageStoreError,
  createImageStore,
  isImageKey,
  resolveImageStoreConfig,
  type ImageStore,
} from '../apps/http-server/src/storage';

interface Options {
  apply: boolean;
  source: string;
  limit: number | null;
  quiet: boolean;
}

interface Summary {
  copied: number;
  skipped: number;
  verified: number;
  rejectedNames: string[];
  failures: Array<{ key: string; reason: string }>;
}

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const USAGE = `Usage: pnpm exec tsx scripts/migrate-images-to-object-store.ts [options]

  --apply        Perform the copy. Without it the run is a dry run.
  --source DIR   Source directory. Overrides IMAGE_STORAGE_DIR.
  --limit N      Copy at most N objects, then stop.
  --quiet        Only print the summary and any failures.
  --help         Print this usage.

Exit codes: 0 success, 1 some objects failed, 2 refused (nothing written).`;

function parseArgs(argv: string[]): Options | 'help' {
  let apply = false;
  let source = '';
  let limit: number | null = null;
  let quiet = false;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    switch (arg) {
      case '--apply':
        apply = true;
        break;
      case '--source': {
        const value = argv[++index];
        if (!value) throw new Error('--source requires a directory');
        source = value;
        break;
      }
      case '--limit': {
        const value = argv[++index];
        const parsed = Number(value);
        if (!value || !Number.isInteger(parsed) || parsed < 1) {
          throw new Error('--limit requires a positive integer');
        }
        limit = parsed;
        break;
      }
      case '--quiet':
        quiet = true;
        break;
      case '--help':
      case '-h':
        return 'help';
      default:
        throw new Error(`unknown option: ${arg}`);
    }
  }

  return { apply, source, limit, quiet };
}

function contentTypeFor(key: string): string {
  const extension = key.split('.').pop()?.toLowerCase();
  switch (extension) {
    case 'png':
      return 'image/png';
    case 'jpg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

async function copyOne(
  store: ImageStore,
  key: string,
  bytes: Buffer
): Promise<'copied' | 'verified'> {
  const existing = await store.get(key);
  if (existing !== null) {
    return 'verified';
  }
  await store.put(key, bytes, contentTypeFor(key));

  const readBack = await store.get(key);
  if (readBack === null) {
    throw new Error('object is absent immediately after a successful write');
  }
  if (!readBack.equals(bytes)) {
    throw new Error(
      `read-back differs from the source (${readBack.length} bytes back, ${bytes.length} sent)`
    );
  }
  return 'copied';
}

async function run(options: Options): Promise<number> {
  const config = resolveImageStoreConfig();
  if (config.kind !== 's3') {
    console.error(
      'Refusing to run: no destination bucket is configured.\n' +
        '  Set IMAGE_S3_BUCKET (and credentials) to migrate into, or unset it to\n' +
        '  keep serving images from local disk.\n' +
        '  Nothing was read, copied or deleted.'
    );
    return 2;
  }

  const sourceDir =
    options.source || process.env.IMAGE_STORAGE_DIR || join(process.cwd(), 'uploads', 'images');

  let entries: string[];
  try {
    const dirStat = await stat(sourceDir);
    if (!dirStat.isDirectory()) {
      console.error(`Refusing to run: ${sourceDir} is not a directory.`);
      return 2;
    }
    entries = await readdir(sourceDir);
  } catch (error) {
    console.error(
      `Refusing to run: cannot read source directory ${sourceDir}: ` +
        `${error instanceof Error ? error.message : String(error)}\n` +
        '  Nothing was written.'
    );
    return 2;
  }

  const store = createImageStore(config);

  const summary: Summary = {
    copied: 0,
    skipped: 0,
    verified: 0,
    rejectedNames: [],
    failures: [],
  };

  const candidates = entries.filter(entry => {
    if (!isImageKey(entry)) {
      summary.rejectedNames.push(entry);
      return false;
    }
    return true;
  });
  const selected = options.limit === null ? candidates : candidates.slice(0, options.limit);

  if (!options.quiet) {
    out(
      `${options.apply ? 'Migrating' : 'Would migrate'} ${selected.length} image(s) from ` +
        `${sourceDir} to s3://${config.bucket} at ${config.endpoint}` +
        (options.limit === null ? '' : ` (limit ${options.limit})`)
    );
    if (!options.apply) {
      out('Dry run. Re-run with --apply to copy.');
    }
  }

  for (const key of selected) {
    if (!options.apply) {
      try {
        const bytes = await readFile(join(sourceDir, key));
        summary.skipped++;
        if (!options.quiet) {
          out(`  would copy ${key} (${bytes.length} bytes)`);
        }
      } catch (error) {
        summary.failures.push({
          key,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      continue;
    }

    try {
      const bytes = await readFile(join(sourceDir, key));
      const result = await copyOne(store, key, bytes);
      summary[result]++;
      if (!options.quiet) {
        out(`  ${result === 'copied' ? 'copied  ' : 'present '} ${key} (${bytes.length} bytes)`);
      }
    } catch (error) {
      summary.failures.push({
        key,
        reason: error instanceof ImageStoreError ? error.message : String(error),
      });
      if (!options.quiet) {
        console.error(`  FAILED   ${key}: ${summary.failures.at(-1)!.reason}`);
      }
    }
  }

  if (!options.quiet && options.apply) {
    out(
      `Done. copied=${summary.copied} already-present=${summary.verified} ` +
        `failed=${summary.failures.length}`
    );
  }
  if (summary.rejectedNames.length > 0) {
    process.stderr.write(
      `Skipped ${summary.rejectedNames.length} file(s) whose name is not a valid image id: ` +
        `${summary.rejectedNames.slice(0, 10).join(', ')}` +
        (summary.rejectedNames.length > 10 ? ', ...' : '') +
        '\n'
    );
  }
  if (summary.failures.length > 0) {
    console.error(`Failed to migrate ${summary.failures.length} object(s). Sources are untouched.`);
    return 1;
  }
  return 0;
}

async function main(): Promise<void> {
  let options: Options;
  try {
    const parsed = parseArgs(process.argv.slice(2));
    if (parsed === 'help') {
      out(USAGE);
      return;
    }
    options = parsed;
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    process.exit(2);
  }

  try {
    process.exit(await run(options));
  } catch (error) {
    console.error(
      `Migration aborted: ${error instanceof Error ? error.message : String(error)}. ` +
        'No source file was deleted.'
    );
    process.exit(2);
  }
}

void main();
