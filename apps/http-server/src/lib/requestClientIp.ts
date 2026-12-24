import { BFF_CLIENT_HEADER, verifyBffClient } from '@dripl/utils/bff-client';

export function requestClientIp(request: {
  get: (name: typeof BFF_CLIENT_HEADER) => string | undefined;
  ip: string | undefined;
}): string {
  const signedIp = verifyBffClient(request.get(BFF_CLIENT_HEADER), process.env.BFF_CLIENT_SECRET);
  if (signedIp) return signedIp;

  // With TRUST_PROXY=true Express (`trust proxy` = 1) resolves req.ip from the
  // rightmost X-Forwarded-For hop written by the single trusted proxy.
  return request.ip ?? 'anonymous';
}
