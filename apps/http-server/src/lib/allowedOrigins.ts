import { parseAllowedOrigins } from '@dripl/utils/origin';

export function getAllowedOrigins(): string[] {
  const allowed = parseAllowedOrigins([
    process.env.FRONTEND_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]);

  if (process.env.NODE_ENV !== 'production' && !allowed.includes('http://localhost:3000')) {
    allowed.push('http://localhost:3000');
  }

  return allowed;
}
