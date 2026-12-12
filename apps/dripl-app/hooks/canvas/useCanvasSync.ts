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

/**
 * Collaboration wiring for the canvas (ActionManager-style extraction).
 *
 * Owns everything that used to live inline in RoughCanvas:
 * - gesture lock mirroring (local ref → `element-lock` messages + remote
 *   reconcile guard),
 * - frontend tombstones (local + applied-remote deletes suppress stale
 *   add/update resurrection),
 * - `useCollaboration` callbacks (authoritative full sync, version-fenced
 *   delta merge),
 * - the broadcast-on-local-change effect with remote-echo suppression,
 * - the read-only-until-initial-sync guard.
 */
export function useCanvasSync({
  roomSlug,
  shareToken = null,
  preserveEncryptedBootstrap = false,
  displayName,
  elements,
}: UseCanvasSyncOptions) {
  const setElements = useCanvasStore(state => state.setElements);
  // `elements` reaches this hook through `useShallow` (RoughCanvas), which
  // hides a publication whose contents are shallow-equal to the previous
  // scene - the first sync into an empty room is exactly that. The broadcast
  // effect must still run for it, or its one-shot remote-echo suppression
  // leaks onto the next local edit and swallows it. `spatialVersion` is bumped
  // by every `sceneChange`, so it is the precise publication counter to key on.
  const sceneVersion = useCanvasStore(state => state.spatialVersion);

  const suppressRemoteBroadcastRef = useRef(false);
  const hasReceivedInitialSyncRef = useRef(false);
  const hasReceivedLiveSceneRef = useRef(false);
  // Frontend tombstones: ids are scoped to one room scene. A stale remote
  // add/update for a deleted id is ignored instead of resurrecting it.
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

  // Gesture-lock guard for remote reconciliation. The collab callbacks are
  // registered below before the gesture hook exists, so they read through
  // this holder — published in an effect, never during render.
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
      // Legacy encrypted-only rows can bootstrap from the decrypted scene
      // until we see live data. A plaintext or established live room can be
      // intentionally empty, including after deleting every element remotely.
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
      // Remote-applied change: refresh the baseline without tombstoning.
      // Remote deletes are recorded via appliedDeleted in onRemoteElements.
      knownElementsRef.current = new Map(elements.map(el => [el.id, el]));
      return;
    }
    // Local change: ids that vanished since the last baseline are local
    // deletes — tombstone them so a racing remote add cannot resurrect them.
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
      // Do not let a room page create local edits before the authenticated
      // initial sync. Once sync has arrived, the server's readOnly flag owns
      // the state and offline edits remain queueable.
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
