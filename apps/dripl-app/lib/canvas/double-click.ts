import { v4 as uuidv4 } from 'uuid';
import type { DriplElement, LinearElement } from '@dripl/common';
import type { CanvasTextInput } from '@/lib/store/types';
import { createArrowLabel } from '@/utils/tools/arrow';
import { isSafeHttpUrl } from '@/utils/export/normalize';

export interface DoubleClickDeps {
  getElementAtPosition: (x: number, y: number) => DriplElement | null | undefined;
  setTextInput: (state: CanvasTextInput | null) => void;
  canEdit?: (element: DriplElement) => boolean;
}

export function handleDoubleClick(
  point: { x: number; y: number },
  elements: DriplElement[],
  deps: DoubleClickDeps
): boolean {
  const hit = deps.getElementAtPosition(point.x, point.y);
  if (!hit || hit.locked || deps.canEdit?.(hit) === false) return false;
  if (hit.type === 'embed') {
    if (isSafeHttpUrl(hit.url)) window.open(hit.url, '_blank', 'noopener,noreferrer');
    return true;
  }
  const isContainer = ['arrow', 'rectangle', 'ellipse', 'diamond'].includes(hit.type);
  const label =
    hit.type === 'text'
      ? hit
      : isContainer
        ? elements.find(
            element =>
              element.type === 'text' &&
              !element.isDeleted &&
              (element.id === hit.labelId ||
                element.containerId === hit.id ||
                hit.boundElements?.some(ref => ref.type === 'text' && ref.id === element.id))
          )
        : undefined;
  if (label && label.type === 'text') {
    if (label.locked || deps.canEdit?.(label) === false) return true;
    deps.setTextInput({
      x: label.x,
      y: label.y,
      id: uuidv4(),
      existingElementId: label.id,
      value: label.originalText ?? label.text,
    });
    return true;
  }
  if (!isContainer) return false;
  const position =
    hit.type === 'arrow'
      ? createArrowLabel(hit as LinearElement)
      : { x: hit.x + 5, y: hit.y + hit.height / 2 - 12 };
  deps.setTextInput({ x: position.x, y: position.y, id: uuidv4(), containerId: hit.id, value: '' });
  return true;
}
