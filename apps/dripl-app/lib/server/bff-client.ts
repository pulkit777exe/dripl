import { BFF_CLIENT_HEADER, signBffClient } from '@dripl/utils/bff-client';

export function bffClientHeaders(headers: Pick<Headers, 'get'>): Record<string, string> {
  const secret = process.env.BFF_CLIENT_SECRET;
  if (!secret) return {};

  // Vercel controls this header. Self-hosting requires a trusted final proxy
  // that overwrites or appends the address of its immediate client.
  const ip =
    process.env.VERCEL === '1'
      ? headers.get('x-vercel-forwarded-for')?.trim()
      : process.env.TRUST_PROXY === 'true'
        ? headers.get('x-forwarded-for')?.split(',').at(-1)?.trim()
        : undefined;
  const signed = ip && signBffClient(ip, secret);
  return signed ? { [BFF_CLIENT_HEADER]: signed } : {};
}
