import type { DriplElement } from '@dripl/common';

export function computeRotationAngle(
  element: Pick<DriplElement, 'x' | 'y' | 'width' | 'height'>,
  pointerX: number,
  pointerY: number
): number {
  const cx = element.x + element.width / 2;
  const cy = element.y + element.height / 2;
  return Math.atan2(pointerY - cy, pointerX - cx) + Math.PI / 2;
}
