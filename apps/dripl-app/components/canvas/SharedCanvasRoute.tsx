'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { base64ToKey, decrypt } from '@dripl/utils/encryption';
import { normalizeLegacyArrowBindings } from '@dripl/common/arrow-binding';
import { DriplElementSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { z } from 'zod';
import { useCanvasStore } from '@/lib/store';
import { CanvasBootstrap } from '@/components/canvas/CanvasBootstrap';
import { CanvasControls } from '@/components/canvas/CanvasControls';
import { CanvasToolbar } from '@/components/canvas/CanvasToolbar';
import { TopBar } from '@/components/canvas/TopBar';
import { Spinner } from '@/components/button/Spinner';
import type { SharedFileResponse } from '@/lib/api';

const CommandPalette = dynamic(
  () => import('@/components/canvas/CommandPalette').then(m => m.CommandPalette),
  { ssr: false }
);

export type SharedCanvasRouteProps = {
  token: string;
  share: SharedFileResponse;
};

export function SharedCanvasRoute({ token, share }: SharedCanvasRouteProps) {
  const permission = share.permission === 'edit' ? 'edit' : 'view';
  const [scene, setScene] = useState<'ready' | 'pending' | { error: string }>('pending');

  const setElements = useCanvasStore(state => state.setElements);
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const setFileMetadata = useCanvasStore(state => state.setFileMetadata);
  const setUserId = useCanvasStore(state => state.setUserId);
  const appliedPayloadRef = useRef<Pick<
    SharedFileResponse,
    'elements' | 'encryptedPayload'
  > | null>(null);

  useEffect(() => {
    const applied = appliedPayloadRef.current;
    if (
      applied &&
      applied.elements === share.elements &&
      applied.encryptedPayload === share.encryptedPayload
    ) {
      setFileMetadata(share.file.id, share.file.name);
      return;
    }
    let cancelled = false;

    const loadScene = async () => {
      try {
        let nextElements: unknown[] = [];

        if (share.encryptedPayload) {
          const keyBase64 = readKeyFromHash();
          if (!keyBase64) {
            throw new Error('Missing encryption key in share URL fragment.');
          }
          const cryptoKey = await base64ToKey(keyBase64);
          const decrypted = await decrypt<unknown[]>(share.encryptedPayload, cryptoKey);
          nextElements = Array.isArray(decrypted) ? decrypted : [];
        } else {
          nextElements = Array.isArray(share.elements) ? share.elements : [];
        }

        const parsedElements = z
          .array(DriplElementSchema)
          .max(MAX_SCENE_ELEMENTS)
          .safeParse(nextElements.map(normalizeLegacyArrowBindings));
        if (!parsedElements.success) {
          throw new Error('Shared scene contains invalid elements.');
        }
        const typedElements = parsedElements.data as DriplElement[];
        if (cancelled) return;

        setElements(typedElements, { skipHistory: true });
        setSelectedIds(new Set<string>());
        setFileMetadata(share.file.id, share.file.name);
        setUserId(crypto.randomUUID());
        appliedPayloadRef.current = {
          elements: share.elements,
          encryptedPayload: share.encryptedPayload,
        };
        setScene('ready');
      } catch (error) {
        if (cancelled) return;
        setScene({
          error: error instanceof Error ? error.message : 'Unable to open share link',
        });
      }
    };

    queueMicrotask(() => {
      if (!cancelled) void loadScene();
    });
    return () => {
      cancelled = true;
    };
  }, [
    share.elements,
    share.encryptedPayload,
    share.file.id,
    share.file.name,
    setElements,
    setFileMetadata,
    setSelectedIds,
    setUserId,
  ]);

  const readOnly = permission === 'view';
  if (typeof scene === 'object' && 'error' in scene) {
    return (
      <div className="flex h-dvh items-center justify-center bg-[#f5f0e8] px-6">
        <p className="max-w-xl text-center text-[#8a2d20]">{scene.error}</p>
      </div>
    );
  }

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#f5f0e8]">
      {!readOnly && <TopBar />}
      {scene === 'pending' ? (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-[#f5f0e8]"
          role="status"
          aria-label="Loading shared canvas"
        >
          <Spinner className="size-6 text-[#7a7267]" />
        </div>
      ) : (
        <CanvasBootstrap
          mode="room"
          roomSlug={share.file.id}
          shareToken={token}
          preserveEncryptedBootstrap={Boolean(share.encryptedPayload)}
          theme="light"
          readOnly={readOnly}
        />
      )}
      {!readOnly && (
        <div className="absolute left-1/2 top-16 z-20 -translate-x-1/2 lg:top-4">
          <CanvasToolbar />
        </div>
      )}
      <div className="canvas-bottom-dock">
        <div className="canvas-bottom-dock-status rounded-lg bg-white/95 px-4 py-2 text-sm font-medium text-[#1a1a1a] shadow">
          {readOnly ? 'View only' : 'Shared edit mode · transport is not E2EE'}
        </div>
        <CanvasControls />
      </div>
      {!readOnly && <CommandPalette />}
    </div>
  );
}

function readKeyFromHash(): string | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash.slice(1);
  if (!hash) return null;
  const params = new URLSearchParams(hash);
  return params.get('key');
}
