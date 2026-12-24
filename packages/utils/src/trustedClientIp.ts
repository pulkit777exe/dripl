/**
 * Resolves the trusted client IP from an ingress header, using the same rule as
 * the BFF client signature in `bff-client.ts`: the rightmost hop of
 * `x-forwarded-for` (written by the last trusted proxy), falling back to
 * `x-real-ip`.
 *
 * Only call this when `TRUST_PROXY=true` and a single trusted proxy overwrites
 * or appends forwarded headers. Otherwise `X-Forwarded-For` is attacker-controlled.
 */
export function trustedClientIp(headers: Pick<Headers, 'get'>): string | null {
  if (process.env.TRUST_PROXY !== 'true') return null;

  const forwarded = headers.get('x-forwarded-for')?.trim();
  if (forwarded) {
    // With an appending proxy the rightmost entry is the address the proxy saw.
    // Validate it as an IP before using it as a rate-limit key.
    const candidates = forwarded.split(',').reverse();
    for (const candidate of candidates) {
      const ip = candidate.trim();
      if (isIpLiteral(ip)) return ip;
    }
  }

  const realIp = headers.get('x-real-ip')?.trim();
  return realIp && isIpLiteral(realIp) ? realIp : null;
}

function isIpLiteral(value: string): boolean {
  // Avoid importing node:net so this module works in edge/middleware runtimes;
  // IPv4 and IPv6 literal check with a bounded length.
  if (value.length === 0 || value.length > 45) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    return value.split('.').every(part => Number(part) <= 255);
  }
  return /^[0-9a-f:]+$/i.test(value) && value.includes(':');
}
