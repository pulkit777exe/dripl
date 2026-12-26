import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

export const BFF_CLIENT_HEADER = 'x-dripl-bff-client';
export const BFF_SERVER_SUBJECT = 'bff';
const MAX_CLOCK_DIFFERENCE_MS = 60_000;

function isSubject(value: string): boolean {
  return isIP(value) !== 0 || value === BFF_SERVER_SUBJECT;
}

function signature(value: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(`dripl:bff-client:v1:${value}`).digest();
}

export function signBffClient(
  ip: string,
  secret: string | undefined,
  now = Date.now()
): string | undefined {
  if (!secret || !isSubject(ip)) return undefined;
  const value = `${now}|${ip}`;
  return `${value}|${signature(value, secret).toString('hex')}`;
}

export function verifyBffClient(
  header: string | undefined,
  secret: string | undefined,
  now = Date.now()
): string | undefined {
  if (!secret || !header || header.length > 128) return undefined;
  const [timestamp, ip, digest, extra] = header.split('|');
  if (
    extra !== undefined ||
    !timestamp ||
    !/^\d{13}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > MAX_CLOCK_DIFFERENCE_MS ||
    !ip ||
    !isSubject(ip) ||
    !digest ||
    !/^[a-f0-9]{64}$/.test(digest)
  ) {
    return undefined;
  }
  const expected = signature(`${timestamp}|${ip}`, secret);
  return timingSafeEqual(Buffer.from(digest, 'hex'), expected) ? ip : undefined;
}
