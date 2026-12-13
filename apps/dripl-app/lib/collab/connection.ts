'use client';

import { apiClient } from '@/lib/api';

export function safeColor(value: string | null | undefined, fallback: string): string {
  return value && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

export async function getWsTicket(
  shareToken?: string | null,
  signal?: AbortSignal
): Promise<string> {
  return shareToken
    ? apiClient.getShareWsTicket(shareToken, signal)
    : apiClient.getWsTicket(signal);
}
