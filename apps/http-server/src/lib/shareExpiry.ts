import { z } from 'zod';

export const DEFAULT_SHARE_TTL_HOURS = 24;
export const MAX_SHARE_TTL_HOURS = 720;

const HOUR_MS = 60 * 60 * 1000;

export const shareExpiryFields = {
  expiresAt: z.coerce
    .date()
    .refine(value => value.getTime() > Date.now(), 'Expiry must be in the future')
    .refine(
      value => value.getTime() <= Date.now() + MAX_SHARE_TTL_HOURS * HOUR_MS,
      `Expiry must be within ${MAX_SHARE_TTL_HOURS} hours`
    )
    .optional(),
  expiresInHours: z.number().int().positive().max(MAX_SHARE_TTL_HOURS).optional(),
};

export interface ShareExpiryInput {
  expiresAt?: Date;
  expiresInHours?: number;
}

export function resolveShareExpiry(input: ShareExpiryInput, now = Date.now()): Date {
  const requested = input.expiresAt
    ? input.expiresAt.getTime()
    : now + (input.expiresInHours ?? DEFAULT_SHARE_TTL_HOURS) * HOUR_MS;
  return new Date(Math.min(requested, now + MAX_SHARE_TTL_HOURS * HOUR_MS));
}
