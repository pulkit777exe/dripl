'use client';

import { useEffect, useRef } from 'react';
import type { DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { useCollaboration } from '@/hooks/useCollaboration';
import { reconcileScene } from '@/lib/scene';
import { createTombstoneStore } from '@/lib/collab/tombstones';
import { useGestureLocks } from './useGestureLocks';

interface UseCanvasSyncOptions {
  roomSlug: string | null;
  shareToken?: string | null;
  preserveEncryptedBootstrap?: boolean;
  displayName: string | null;
  elements: DriplElement[];
}

export function useCanvasSync({
  roomSlug,
  shareToken = null,
  preserveEncryptedBootstrap = false,
  displayName,
  elements,
}: UseCanvasSyncOptions) {
  const setElements = useCanvasStore(state => state.setElements);
  const sceneVersion = useCanvasStore(state => state.spatialVersion);

  const suppressRemoteBroadcastRef = useRef(false);
  const hasReceivedInitialSyncRef = useRef(false);
  const hasReceivedLiveSceneRef = useRef(false);
  const tombstonesRef = useRef(createTombstoneStore());
  const knownElementsRef = useRef<Map<string, DriplElement> | null>(null);

  useEffect(() => {
    hasReceivedInitialSyncRef.current = false;
    hasReceivedLiveSceneRef.current = false;
    suppressRemoteBroadcastRef.current = false;
    tombstonesRef.current.clear();
    knownElementsRef.current = null;
    if (roomSlug) useCanvasStore.getState().clearHistory();
  }, [roomSlug, shareToken]);

  const isGestureLockedRef = useRef<(id: string) => boolean>(() => false);

  const {
    collaborators,
    broadcastElements,
    broadcastCursor,
    lockElement,
    unlockElement,
    heartbeatLockElement,
    isConnected,
    connectionMessage,
  } = useCollaboration(roomSlug, {
    displayName,
    shareToken,
    onFullSync: remoteElements => {
      const preserveRemoteHistory = hasReceivedInitialSyncRef.current;
      hasReceivedInitialSyncRef.current = true;
      suppressRemoteBroadcastRef.current = true;
      const localElements = useCanvasStore.getState().elements;
      const keepShareScene =
        preserveEncryptedBootstrap &&
        !hasReceivedLiveSceneRef.current &&
        remoteElements.length === 0 &&
        localElements.length > 0;
      if (!keepShareScene) hasReceivedLiveSceneRef.current = true;
      const next = new Map(
        (keepShareScene ? localElements : remoteElements).map(element => [element.id, element])
      );
      const previous = knownElementsRef.current;
      if (previous) {
        tombstonesRef.current.add(
          [...previous.keys()].filter(id => !next.has(id)),
          previous
        );
      }
      tombstonesRef.current.forget(next.keys());
      knownElementsRef.current = next;
      if (!keepShareScene) {
        setElements(remoteElements, { skipHistory: true, preserveRemoteHistory });
      }
    },
    onRemoteElements: (added, updated, deleted, moved) => {
      const state = useCanvasStore.getState();
      const { nextById, changed, appliedDeleted } = reconcileScene({
        localById: state.elementsById,
        added,
        updated,
        deleted,
        moved,
        draftId: state.draftElement?.id,
        isLocked: id => isGestureLockedRef.current(id),
        tombstones: tombstonesRef.current,
      });
      if (appliedDeleted.length > 0) tombstonesRef.current.add(appliedDeleted, state.elementsById);
      if (changed) {
        hasReceivedLiveSceneRef.current = true;
        suppressRemoteBroadcastRef.current = true;
        state.setElements(Array.from(nextById.values()), {
          skipHistory: true,
          preserveRemoteHistory: true,
        });
      }
    },
  });

  const { activeGestureLocksRef, lockElementsForGesture, unlockGestureElements, isGestureLocked } =
    useGestureLocks(lockElement, unlockElement, heartbeatLockElement);

  useEffect(() => {
    isGestureLockedRef.current = isGestureLocked;
  }, [isGestureLocked]);

  useEffect(() => {
    if (!roomSlug) return;
    if (suppressRemoteBroadcastRef.current) {
      suppressRemoteBroadcastRef.current = false;
      knownElementsRef.current = new Map(elements.map(el => [el.id, el]));
      return;
    }
    const previous = knownElementsRef.current;
    const next = new Map(elements.map(element => [element.id, element]));
    if (previous) {
      tombstonesRef.current.add(
        [...previous.keys()].filter(id => !next.has(id)),
        previous
      );
    }
    knownElementsRef.current = next;
    broadcastElements(elements);
  }, [broadcastElements, elements, roomSlug, sceneVersion]);

  useEffect(() => {
    if (roomSlug && !hasReceivedInitialSyncRef.current) {
      useCanvasStore.getState().setReadOnly(true);
    }
  }, [isConnected, roomSlug, shareToken]);

  return {
    activeGestureLocksRef,
    lockElementsForGesture,
    unlockGestureElements,
    collaborators,
    broadcastElements,
    broadcastCursor,
    lockElement,
    unlockElement,
    isConnected,
    connectionMessage,
  };
}
