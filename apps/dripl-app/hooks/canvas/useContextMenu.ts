'use client';

import { useCallback, useEffect, useState } from 'react';
import { screenToCanvas, type Viewport } from '@/utils/canvas-coordinates';
import type { DriplElement } from '@dripl/common';

interface UseContextMenuOptions {
  readOnly: boolean;
  viewport: Viewport;
  getElementAtPosition: (
    x: number,
    y: number,
    includeLocked?: boolean
  ) => DriplElement | null | undefined;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  elementId: string | null;
}

export function useContextMenu({
  readOnly,
  viewport,
  getElementAtPosition,
  selectedIds,
  setSelectedIds,
}: UseContextMenuOptions) {
  const [contextMenuState, setContextMenuState] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    if (readOnly) setContextMenuState(null);
  }, [readOnly]);

  const openContextMenuAt = useCallback(
    (clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'top'>) => {
      if (readOnly) return;
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const point = screenToCanvas(x, y, viewport);
      const element = getElementAtPosition(point.x, point.y, true);
      if (!element || element.locked) setSelectedIds(new Set());
      else if (!selectedIds.has(element.id)) setSelectedIds(new Set([element.id]));
      setContextMenuState({ x, y, elementId: element?.id ?? null });
    },
    [getElementAtPosition, readOnly, selectedIds, setSelectedIds, viewport]
  );
  const openContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (readOnly) return;
      event.preventDefault();
      openContextMenuAt(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    },
    [openContextMenuAt, readOnly]
  );

  return { contextMenuState, setContextMenuState, openContextMenu, openContextMenuAt };
}
