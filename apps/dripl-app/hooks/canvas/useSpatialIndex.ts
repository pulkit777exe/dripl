import { useMemo, useRef } from 'react';
import RBush from 'rbush';
import type { DriplElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';
import { useCanvasStore } from '@/lib/store';
import type { Viewport } from '@/utils/canvas-coordinates';

export interface SpatialItem {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  id: string;
}

export interface SpatialIndexState {
  tree: RBush<SpatialItem>;
  byId: Map<string, DriplElement>;
  elementIds: Set<string>;
  order: Map<string, number>;
}

const sameSpatialItem = (a: SpatialItem, b: SpatialItem): boolean => a.id === b.id;

function removeBox(tree: RBush<SpatialItem>, box: Omit<SpatialItem, 'id'> & { id: string }): void {
  tree.remove(box, sameSpatialItem);
}

export function useSpatialIndex(
  elements: DriplElement[],
  viewport: Viewport
): { spatialIndex: SpatialIndexState; visibleElements: DriplElement[] } {
  const spatialIndexRef = useRef<SpatialIndexState>({
    tree: new RBush<SpatialItem>(),
    byId: new Map<string, DriplElement>(),
    elementIds: new Set<string>(),
    order: new Map<string, number>(),
  });

  const spatialVersion = useCanvasStore(s => s.spatialVersion);
  const spatialChangedIds = useCanvasStore(s => s.spatialChangedIds);
  const spatialChangedIdsVersion = useCanvasStore(s => s.spatialChangedIdsVersion);
  const spatialIndex = useMemo<SpatialIndexState>(() => {
    const prev = spatialIndexRef.current;
    const currentElementsById = useCanvasStore.getState().elementsById;
    const hasTransientHints =
      spatialChangedIdsVersion === spatialVersion && spatialChangedIds.length > 0;
    const canApplyTransientHints =
      hasTransientHints &&
      spatialChangedIds.every(id => prev.elementIds.has(id) && currentElementsById.has(id));

    if (canApplyTransientHints) {
      for (const id of spatialChangedIds) {
        const previous = prev.byId.get(id);
        const next = currentElementsById.get(id);
        if (!previous || !next) continue;

        const needsReindex = previous.version !== next.version;
        if (needsReindex) {
          const previousBounds = getElementBounds(previous);
          removeBox(prev.tree, {
            minX: previousBounds.x,
            minY: previousBounds.y,
            maxX: previousBounds.x + previousBounds.width,
            maxY: previousBounds.y + previousBounds.height,
            id,
          });
          const nextBounds = getElementBounds(next);
          prev.tree.insert({
            minX: nextBounds.x,
            minY: nextBounds.y,
            maxX: nextBounds.x + nextBounds.width,
            maxY: nextBounds.y + nextBounds.height,
            id,
          });
        }
        prev.byId.set(id, next);
      }
      return prev;
    }

    const prevIds = prev.elementIds;
    const currentIds = new Set(elements.map(e => e.id));

    const added = elements.filter(e => !prevIds.has(e.id));
    const removed = [...prevIds].filter(id => !currentIds.has(id));
    const updated = elements.filter(e => {
      const prevEl = prev.byId.get(e.id);
      if (!prevEl) return true;
      if (prevEl.version !== e.version) return true;
      return (
        prevEl.x !== e.x ||
        prevEl.y !== e.y ||
        prevEl.width !== e.width ||
        prevEl.height !== e.height ||
        prevEl.angle !== e.angle ||
        prevEl.strokeWidth !== e.strokeWidth ||
        prevEl.points !== e.points
      );
    });

    if (added.length + removed.length + updated.length > elements.length * 0.4) {
      const tree = new RBush<SpatialItem>();
      const byId = new Map<string, DriplElement>();
      const elementIds = new Set<string>();
      const order = new Map<string, number>();
      elements.forEach((element, index) => {
        const bounds = getElementBounds(element);
        tree.insert({
          minX: bounds.x,
          minY: bounds.y,
          maxX: bounds.x + bounds.width,
          maxY: bounds.y + bounds.height,
          id: element.id,
        });
        byId.set(element.id, element);
        elementIds.add(element.id);
        order.set(element.id, index);
      });
      spatialIndexRef.current = { tree, byId, elementIds, order };
    } else {
      for (const id of removed) {
        const prevEl = prev.byId.get(id);
        if (prevEl) {
          const bounds = getElementBounds(prevEl);
          removeBox(prev.tree, {
            minX: bounds.x,
            minY: bounds.y,
            maxX: bounds.x + bounds.width,
            maxY: bounds.y + bounds.height,
            id,
          });
          prev.byId.delete(id);
          prevIds.delete(id);
        }
      }
      for (const el of added) {
        const bounds = getElementBounds(el);
        prev.tree.insert({
          minX: bounds.x,
          minY: bounds.y,
          maxX: bounds.x + bounds.width,
          maxY: bounds.y + bounds.height,
          id: el.id,
        });
        prev.byId.set(el.id, el);
        prevIds.add(el.id);
      }
      for (const el of updated) {
        const prevEl = prev.byId.get(el.id);
        if (prevEl) {
          const prevBounds = getElementBounds(prevEl);
          removeBox(prev.tree, {
            minX: prevBounds.x,
            minY: prevBounds.y,
            maxX: prevBounds.x + prevBounds.width,
            maxY: prevBounds.y + prevBounds.height,
            id: el.id,
          });
        }
        const bounds = getElementBounds(el);
        prev.tree.insert({
          minX: bounds.x,
          minY: bounds.y,
          maxX: bounds.x + bounds.width,
          maxY: bounds.y + bounds.height,
          id: el.id,
        });
        prev.byId.set(el.id, el);
      }
    }

    const currentIndex = spatialIndexRef.current;
    currentIndex.order.clear();
    elements.forEach((element, index) => {
      currentIndex.byId.set(element.id, element);
      currentIndex.order.set(element.id, index);
    });

    return spatialIndexRef.current;
  }, [spatialChangedIds, spatialChangedIdsVersion, spatialVersion, elements]);

  const visibleElementsRef = useRef<DriplElement[]>([]);
  const visibleElementsSourceRef = useRef<DriplElement[] | null>(null);
  const visibleElementsIndexRef = useRef<SpatialIndexState | null>(null);
  const visibleElements = useMemo<DriplElement[]>(() => {
    if (elements.length === 0) {
      visibleElementsRef.current = [];
      visibleElementsSourceRef.current = elements;
      visibleElementsIndexRef.current = spatialIndex;
      return visibleElementsRef.current;
    }
    if (spatialIndex.elementIds.size === 0) {
      visibleElementsRef.current = elements;
      visibleElementsSourceRef.current = elements;
      visibleElementsIndexRef.current = spatialIndex;
      return elements;
    }

    const padding = 20;
    const zoom = Math.max(viewport.zoom, 0.0001);
    const worldLeft = -viewport.x / zoom - padding;
    const worldTop = -viewport.y / zoom - padding;
    const worldRight = worldLeft + viewport.width / zoom + padding * 2;
    const worldBottom = worldTop + viewport.height / zoom + padding * 2;
    const candidates = spatialIndex.tree.search({
      minX: worldLeft,
      minY: worldTop,
      maxX: worldRight,
      maxY: worldBottom,
    });

    const nextVisibleElements = candidates
      .map(candidate => spatialIndex.byId.get(candidate.id))
      .filter((element): element is DriplElement => Boolean(element && !element.isDeleted))
      .sort((a, b) => (spatialIndex.order.get(a.id) ?? 0) - (spatialIndex.order.get(b.id) ?? 0));
    const previousVisibleElements = visibleElementsRef.current;
    const sameSource =
      visibleElementsSourceRef.current === elements &&
      visibleElementsIndexRef.current === spatialIndex;
    const sameIds =
      previousVisibleElements.length === nextVisibleElements.length &&
      previousVisibleElements.every(
        (element, index) => element.id === nextVisibleElements[index]?.id
      );

    if (sameSource && sameIds) return previousVisibleElements;
    visibleElementsRef.current = nextVisibleElements;
    visibleElementsSourceRef.current = elements;
    visibleElementsIndexRef.current = spatialIndex;
    return nextVisibleElements;
  }, [elements, spatialIndex, viewport]);

  return { spatialIndex, visibleElements };
}
