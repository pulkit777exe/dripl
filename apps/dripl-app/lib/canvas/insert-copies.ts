'use client';

import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { remapElementReferences } from '@/utils/export/normalize';

export function insertCopies(
  elements: DriplElement[],
  center: boolean | { x: number; y: number } = false
) {
  const state = useCanvasStore.getState();
  if (state.readOnly || elements.length === 0) return false;
  if (elements.length > MAX_SCENE_ELEMENTS - state.elements.length) {
    toast.error('This paste exceeds the canvas element limit.');
    return false;
  }

  let dx = 10;
  let dy = 10;
  if (center) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const element of elements) {
      minX = Math.min(minX, element.x);
      minY = Math.min(minY, element.y);
      maxX = Math.max(maxX, element.x + element.width);
      maxY = Math.max(maxY, element.y + element.height);
    }
    dx =
      (typeof center === 'object' ? center.x : (window.innerWidth / 2 - state.panX) / state.zoom) -
      (minX + maxX) / 2;
    dy =
      (typeof center === 'object' ? center.y : (window.innerHeight / 2 - state.panY) / state.zoom) -
      (minY + maxY) / 2;
  }
  const copies = createCopies(elements, dx, dy);
  state.addElements(copies);
  state.setSelectedIds(new Set(copies.map(element => element.id)));
  return true;
}

export function createCopies(elements: DriplElement[], dx: number, dy: number) {
  const ids = new Map(elements.map(element => [element.id, uuidv4()]));
  const groups = new Map<string, string>();
  for (const element of elements) {
    if (element.type === 'frame')
      groups.set(`frame-${element.id}`, `frame-${ids.get(element.id)!}`);
    for (const group of [
      ...(element.groupIds ?? []),
      ...(element.groupId ? [element.groupId] : []),
    ])
      if (!groups.has(group)) groups.set(group, uuidv4());
  }
  return elements.map(element =>
    remapElementReferences(
      {
        ...element,
        id: ids.get(element.id)!,
        x: element.x + dx,
        y: element.y + dy,
        version: undefined,
        versionNonce: undefined,
        updated: undefined,
        fractionalIndex: undefined,
      },
      ids,
      { dropExternal: true, groups }
    )
  );
}

export function collectCopyElements(elements: readonly DriplElement[], ids: ReadonlySet<string>) {
  const included = new Set(ids);
  for (const element of elements) {
    if (!ids.has(element.id)) continue;
    if (element.labelId) included.add(element.labelId);
    for (const ref of element.boundElements ?? []) {
      if (ref.type === 'text') included.add(ref.id);
    }
  }
  return elements.filter(
    element =>
      !element.isDeleted &&
      (included.has(element.id) ||
        (element.type === 'text' && ids.has(element.containerId ?? element.boundElementId ?? '')))
  );
}
