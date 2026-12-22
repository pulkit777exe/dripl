'use client';

import { useCallback } from 'react';
import {
  isPointNearElement,
  shouldTestInside,
  isPointOnElementOutline,
} from '@dripl/math/intersection';
import type { DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { isPointVisibleInParentFrame } from '@/lib/canvas/frame-membership';
import type { SpatialIndexState } from './useSpatialIndex';

export interface HitBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function useHitTesting(spatialIndex: SpatialIndexState) {
  const getOrderedSpatialCandidates = useCallback(
    (bounds: HitBounds): DriplElement[] =>
      spatialIndex.tree
        .search(bounds)
        .sort((a, b) => (spatialIndex.order.get(b.id) ?? 0) - (spatialIndex.order.get(a.id) ?? 0))
        .map(candidate => spatialIndex.byId.get(candidate.id))
        .filter((element): element is DriplElement => Boolean(element && !element.isDeleted)),
    [spatialIndex]
  );

  const getElementAtPosition = useCallback(
    (x: number, y: number, includeLocked = false): DriplElement | null => {
      const state = useCanvasStore.getState();
      const hitThreshold = Math.max(2, 8 / state.zoom);
      const candidates = getOrderedSpatialCandidates({
        minX: x - hitThreshold,
        minY: y - hitThreshold,
        maxX: x + hitThreshold,
        maxY: y + hitThreshold,
      });
      for (const element of candidates) {
        if (
          state.elementLocks.has(element.id) &&
          state.elementLocks.get(element.id) !== state.userId
        ) {
          continue;
        }
        if (
          (!includeLocked && element.locked) ||
          !isPointVisibleInParentFrame({ x, y }, element, state.elementsById)
        )
          continue;
        const elThreshold = Math.max((element.strokeWidth ?? 2) / 2 + 0.1, 8 / state.zoom);
        const hit = shouldTestInside(element)
          ? isPointNearElement({ x, y }, element, elThreshold)
          : isPointOnElementOutline({ x, y }, element, elThreshold);
        if (!hit) continue;
        if (element.type === 'text' && ('boundElementId' in element || 'containerId' in element)) {
          const containerId =
            ('boundElementId' in element ? element.boundElementId : undefined) ??
            ('containerId' in element ? element.containerId : undefined);
          if (containerId) {
            const container = state.elementsById.get(containerId);
            if (
              container &&
              (includeLocked || !container.locked) &&
              (!state.elementLocks.has(container.id) ||
                state.elementLocks.get(container.id) === state.userId)
            ) {
              return container;
            }
          }
        }
        return element;
      }
      return null;
    },
    [getOrderedSpatialCandidates]
  );

  const getElementsAtPosition = useCallback(
    (x: number, y: number): DriplElement[] => {
      const state = useCanvasStore.getState();
      const hitThreshold = Math.max(2, 8 / state.zoom);
      const candidates = getOrderedSpatialCandidates({
        minX: x - hitThreshold,
        minY: y - hitThreshold,
        maxX: x + hitThreshold,
        maxY: y + hitThreshold,
      });
      const hits: DriplElement[] = [];
      for (const element of candidates) {
        if (
          state.elementLocks.has(element.id) &&
          state.elementLocks.get(element.id) !== state.userId
        ) {
          continue;
        }
        if (element.locked || !isPointVisibleInParentFrame({ x, y }, element, state.elementsById))
          continue;
        const elThreshold = Math.max((element.strokeWidth ?? 2) / 2 + 0.1, 8 / state.zoom);
        const hit = shouldTestInside(element)
          ? isPointNearElement({ x, y }, element, elThreshold)
          : isPointOnElementOutline({ x, y }, element, elThreshold);
        if (!hit) continue;
        if (element.type === 'text') {
          const parentId = element.boundElementId ?? element.containerId;
          const parent = parentId ? state.elementsById.get(parentId) : undefined;
          if (parent && !parent.isDeleted) {
            if (
              !parent.locked &&
              (!state.elementLocks.has(parent.id) ||
                state.elementLocks.get(parent.id) === state.userId) &&
              !hits.some(hit => hit.id === parent.id)
            )
              hits.push(parent);
            continue;
          }
        }
        if (!hits.some(hit => hit.id === element.id)) hits.push(element);
      }
      return hits;
    },
    [getOrderedSpatialCandidates]
  );

  return {
    getOrderedSpatialCandidates,
    getElementAtPosition,
    getElementsAtPosition,
  };
}
