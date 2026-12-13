import { v4 as uuidv4 } from 'uuid';
import type { DriplElement, LinearElement, TextElement } from '@dripl/common';
import type { CanvasTextInput } from '@/lib/store/types';
import { createArrowLabel } from '@/utils/tools/arrow';
import { isSafeHttpUrl } from '@/utils/export/normalize';

export interface DoubleClickDeps {
  getElementAtPosition: (x: number, y: number) => DriplElement | null | undefined;
  setTextInput: (state: CanvasTextInput | null) => void;
  addElement: (element: DriplElement) => void;
  updateElement: (id: string, updates: Partial<DriplElement>) => void;
}

export function handleDoubleClick(
  point: { x: number; y: number },
  elements: DriplElement[],
  deps: DoubleClickDeps
): boolean {
  const doubleClicked = deps.getElementAtPosition(point.x, point.y);
  if (doubleClicked?.type === 'embed') {
    if (isSafeHttpUrl(doubleClicked.url)) window.open(doubleClicked.url, '_blank', 'noopener,noreferrer');
    return true;
  }
  if (doubleClicked?.locked) return false;
  if (doubleClicked?.type === 'text') {
    const existingText =
      'text' in doubleClicked && typeof doubleClicked.text === 'string' ? doubleClicked.text : '';
    deps.setTextInput({
      x: doubleClicked.x,
      y: doubleClicked.y,
      id: uuidv4(),
      existingElementId: doubleClicked.id,
      value: existingText,
    });
    return true;
  }

  if (doubleClicked?.type === 'arrow') {
    const arrow = doubleClicked as LinearElement;

    if (arrow.labelId) {
      const labelElement = elements.find(el => el.id === arrow.labelId) as TextElement | undefined;
      if (labelElement) {
        deps.setTextInput({
          x: labelElement.x,
          y: labelElement.y,
          id: uuidv4(),
          existingElementId: labelElement.id,
          value: labelElement.text,
        });
        return true;
      }
    }

    const label = createArrowLabel(arrow, '');

    const updatedArrow: LinearElement = {
      ...arrow,
      labelId: label.id,
    };

    deps.addElement(label);
    deps.updateElement(arrow.id, updatedArrow);

    deps.setTextInput({
      x: label.x,
      y: label.y,
      id: uuidv4(),
      existingElementId: label.id,
      value: '',
    });
    return true;
  }

  return false;
}
