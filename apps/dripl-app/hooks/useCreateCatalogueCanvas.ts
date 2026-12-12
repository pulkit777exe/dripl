'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/app/context/AuthContext';
import { apiClient } from '@/lib/api';
import { MAX_FILE_CONTENT_BYTES, type DriplElement } from '@dripl/common';

export function useCreateCatalogueCanvas(returnTo: '/library' | '/templates') {
  const { user, loading } = useAuth();
  const router = useRouter();
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loginHref = `/login?next=${encodeURIComponent(returnTo)}`;

  async function createCanvas(id: string, name: string, elements: DriplElement[]) {
    if (loading || inFlight.current) return;
    if (new TextEncoder().encode(JSON.stringify(elements)).byteLength > MAX_FILE_CONTENT_BYTES) {
      setError(
        'This drawing is too large for a saved canvas. You can download it as a .dripl file.'
      );
      return;
    }
    if (!user) {
      router.push(loginHref);
      return;
    }

    inFlight.current = true;
    setPendingId(id);
    setError(null);

    try {
      const file = await apiClient.createFile({ name, content: elements });
      window.dispatchEvent(new CustomEvent('dripl:files-changed'));
      if (mounted.current) router.push(`/file/${encodeURIComponent(file.id)}`);
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof Error && 'status' in error && error.status === 401) {
        router.push(loginHref);
      } else {
        setError(error instanceof Error ? error.message : 'Could not create the canvas.');
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setPendingId(null);
    }
  }

  return { createCanvas, loading, pendingId, error };
}
