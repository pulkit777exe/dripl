import { BFF_CLIENT_HEADER, verifyBffClient } from '@dripl/utils/bff-client';
export function requestClientIp(request: {
  get: (name: typeof BFF_CLIENT_HEADER) => string | undefined;
  ip: string | undefined;
}): string {
  return (
    verifyBffClient(request.get(BFF_CLIENT_HEADER), process.env.BFF_CLIENT_SECRET) ??
    request.ip ??
    'anonymous'
  );
}
