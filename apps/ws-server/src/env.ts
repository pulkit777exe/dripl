import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../../../.env');
const localEnvPath = path.resolve(__dirname, '../../../.env.local');
config({ path: localEnvPath });
config({ path: envPath });

const isProd = process.env.NODE_ENV === 'production';

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    HTTP_SERVER_URL: z.string().min(1, 'HTTP_SERVER_URL is required'),
    WS_PORT: z.string().optional().default('3001'),
    INTERNAL_SECRET: isProd
      ? z.string().min(32, 'INTERNAL_SECRET must be at least 32 characters in production')
      : z.string().optional(),
    UPSTASH_REDIS_REST_URL: z.string().optional(),
    UPSTASH_REDIS_REST_TOKEN: z.string().optional(),
    SENTRY_DSN: z.string().optional(),
    FRONTEND_URL: z.string().optional(),
    NEXT_PUBLIC_APP_URL: z.string().optional(),
  })
  .refine(data => !isProd || data.FRONTEND_URL || data.NEXT_PUBLIC_APP_URL, {
    message: 'FRONTEND_URL or NEXT_PUBLIC_APP_URL is required in production',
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
