import { z } from 'zod';
import { config } from 'dotenv';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const repoRoot = resolve(__dirname, '../../..');
config({ path: resolve(repoRoot, '.env.local') });
config({ path: resolve(repoRoot, '.env') });

const isProd = process.env.NODE_ENV === 'production';

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_SECRET: z
      .string()
      .min(isProd ? 32 : 1, 'JWT_SECRET must be at least 32 characters in production'),
    HTTP_PORT: z.string().optional().default('3002'),
    UPSTASH_REDIS_REST_URL: z.string().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
    GOOGLE_CLIENT_ID: z.string().min(1, 'GOOGLE_CLIENT_ID is required'),
    GOOGLE_CLIENT_SECRET: z.string().min(1, 'GOOGLE_CLIENT_SECRET is required'),
    INTERNAL_SECRET: isProd
      ? z.string().min(32, 'INTERNAL_SECRET must be at least 32 characters in production')
      : z.string().optional(),
    BFF_CLIENT_SECRET: isProd
      ? z.string().min(32, 'BFF_CLIENT_SECRET must be at least 32 characters in production')
      : z.string().optional(),
    FRONTEND_URL: z.string().optional(),
    NEXT_PUBLIC_APP_URL: z.string().optional(),
    SENTRY_DSN: z.string().optional(),
  })
  .refine(data => (isProd ? data.FRONTEND_URL || data.NEXT_PUBLIC_APP_URL : true), {
    message: 'FRONTEND_URL or NEXT_PUBLIC_APP_URL is required in production',
  })
  .refine(data => data.JWT_SECRET !== data.INTERNAL_SECRET, {
    message: 'JWT_SECRET and INTERNAL_SECRET must be different values',
  });

function validateEnv() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('FATAL: Environment validation failed:');
    for (const issue of parsed.error.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }
  return parsed.data;
}

export const env = validateEnv();
