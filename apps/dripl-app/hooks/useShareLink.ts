'use client';

import { useCallback, useState } from 'react';
import { apiClient } from '@/lib/api';

export type SharePermission = 'view' | 'edit';

export interface ShareLinkState {
  url: string | null;
  /** ISO timestamp from the server; every share now has a bounded TTL. */
  expiresAt: string | null;
  permission: SharePermission | null;
  isLoading: boolean;
  copied: boolean;
  error: string | null;
  generate: (permission: SharePermission) => Promise<void>;
  copy: () => Promise<void>;
  reset: () => void;
}

/**
 * Generates and manages a shareable deep link for a file at a given
 * permission. The owner-scoped HTTP API returns the durable URL; keeping
 * that URL intact preserves its server-issued token and encryption-key
 * fragment.
 */
export function useShareLink(
  fileId: string,
  createSnapshotLink?: () => Promise<string>
): ShareLinkState {
  const [permission, setPermission] = useState<SharePermission | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = useCallback(
    async (permission: SharePermission): Promise<void> => {
      setIsLoading(true);
      setError(null);
      setCopied(false);
      try {
        const data = fileId
          ? await apiClient.shareFile(fileId, { permission })
          : { shareUrl: await createSnapshotLink?.(), expiresAt: null, permission: null };
        if (!data.shareUrl) {
          setError('The share service did not return a link.');
          setUrl(null);
          setExpiresAt(null);
          return;
        }
        setUrl(data.shareUrl);
        setPermission(data.permission);
        setExpiresAt(data.expiresAt);
      } catch (error) {
        setError(
          error instanceof Error ? error.message : 'Network error while generating a share link.'
        );
        setUrl(null);
        setExpiresAt(null);
      } finally {
        setIsLoading(false);
      }
    },
    [fileId, createSnapshotLink]
  );

  const copy = useCallback(async (): Promise<void> => {
    if (!url) {
      setError('Generate a share link first, then copy it.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError('Could not copy to clipboard.');
    }
  }, [url]);

  const reset = useCallback(() => {
    setUrl(null);
    setExpiresAt(null);
    setIsLoading(false);
    setCopied(false);
    setError(null);
  }, []);

  return { url, expiresAt, permission, isLoading, copied, error, generate, copy, reset };
}
