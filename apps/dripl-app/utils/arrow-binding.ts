import type { DriplElement, LinearElement, NormalizedBinding, Point } from '@dripl/common';
import { isBindableElement } from '@dripl/common/arrow-binding';
import { getDistanceToBounds } from '@dripl/math/intersection';

export function findBindableElementAtPoint(
  point: Point,
  elements: DriplElement[],
  excludeId: string,
  threshold: number = 20
): DriplElement | null {
  let best: DriplElement | null = null;
  let bestArea = Infinity;

  for (const el of elements) {
    if (el.id === excludeId) continue;
    if (el.isDeleted) continue;
    if (!isBindableElement(el)) continue;

    const dist = getDistanceToBounds(point, el);
    if (dist > threshold) continue;

    const area = el.width * el.height;
    if (area < bestArea) {
      bestArea = area;
      best = el;
    }
  }
  return best;
}

export function bindArrowToElement(
  arrow: LinearElement,
  targetId: string,
  startOrEnd: 'start' | 'end',
  fixedPoint: Point,
  mode: 'inside' | 'orbit',
  elements: DriplElement[]
): DriplElement[] {
  const binding: NormalizedBinding = { elementId: targetId, fixedPoint, mode };
  const bindingKey = startOrEnd === 'start' ? 'startBinding' : 'endBinding';

  const updatedArrow = { ...arrow, [bindingKey]: binding };

  const target = elements.find(e => e.id === targetId);
  if (!target) return elements.map(e => (e.id === arrow.id ? updatedArrow : e));

  const existingBounds = (
    target as DriplElement & { boundElements?: Array<{ id: string; type: string }> }
  ).boundElements;
  const alreadyBound = existingBounds?.some(b => b.id === arrow.id);
  const newBounds = alreadyBound
    ? existingBounds
    : [...(existingBounds || []), { id: arrow.id, type: 'arrow' as const }];

  const updatedTarget = { ...target, boundElements: newBounds };

  return elements.map(e => {
    if (e.id === arrow.id) return updatedArrow;
    if (e.id === targetId) return updatedTarget;
    return e;
  });
}

export function unbindArrowFromElement(
  arrow: LinearElement,
  startOrEnd: 'start' | 'end',
  elements: DriplElement[]
): DriplElement[] {
  const bindingKey = startOrEnd === 'start' ? 'startBinding' : 'endBinding';
  const binding = arrow[bindingKey];
  if (!binding) return elements;

  const updatedArrow = { ...arrow, [bindingKey]: undefined };

  const otherKey = startOrEnd === 'start' ? 'endBinding' : 'startBinding';
  const otherBinding = arrow[otherKey];
  const shouldRemoveFromTarget = !otherBinding || otherBinding.elementId !== binding.elementId;

  if (!shouldRemoveFromTarget) {
    return elements.map(e => (e.id === arrow.id ? updatedArrow : e));
  }

  const target = elements.find(e => e.id === binding.elementId);
  if (!target) return elements.map(e => (e.id === arrow.id ? updatedArrow : e));

  const existingBounds = (
    target as DriplElement & { boundElements?: Array<{ id: string; type: string }> }
  ).boundElements;
  const updatedTarget = {
    ...target,
    boundElements: existingBounds?.filter(b => b.id !== arrow.id) ?? [],
  };

  return elements.map(e => {
    if (e.id === arrow.id) return updatedArrow;
    if (e.id === binding.elementId) return updatedTarget;
    return e;
  });
}

export function unbindAffectedByDeletion(
  deletedIds: string[],
  elements: DriplElement[]
): DriplElement[] {
  const deletedSet = new Set(deletedIds);
  let result = elements;

  for (const el of elements) {
    if (el.type !== 'arrow' && el.type !== 'line') continue;
    const arrow = el as LinearElement;

    if (arrow.startBinding && deletedSet.has(arrow.startBinding.elementId)) {
      result = unbindArrowFromElement(arrow, 'start', result);
    }
    const updatedArrow = result.find(e => e.id === arrow.id) as LinearElement | undefined;
    if (updatedArrow?.endBinding && deletedSet.has(updatedArrow.endBinding.elementId)) {
      result = unbindArrowFromElement(updatedArrow, 'end', result);
    }
  }

  return result;
}
