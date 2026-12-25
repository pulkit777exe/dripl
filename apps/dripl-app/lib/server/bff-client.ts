import { BFF_CLIENT_HEADER, BFF_SERVER_SUBJECT, signBffClient } from '@dripl/utils/bff-client';
import { trustedClientIp } from '@dripl/utils/trusted-client-ip';

export function trustedBffClientIp(headers: Pick<Headers, 'get'>): string | null {
  if (process.env.VERCEL === '1') {
    return headers.get('x-vercel-forwarded-for')?.trim() || null;
  }
  return trustedClientIp(headers);
}

export function bffClientHeaders(headers: Pick<Headers, 'get'>): Record<string, string> {
  const secret = process.env.BFF_CLIENT_SECRET;
  if (!secret) return {};

  const ip = trustedBffClientIp(headers) ?? BFF_SERVER_SUBJECT;
  const signed = signBffClient(ip, secret);
  if (!signed) return {};
  return { [BFF_CLIENT_HEADER]: signed };
}
