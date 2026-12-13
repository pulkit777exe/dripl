import type { DriplElement, LinearElement } from '@dripl/common';
import { recalculateBinding } from '@/utils/arrow-routing';
import { updateArrowLabelPosition, updateBoundTextPosition } from '@/utils/textBindingUtils';

export function buildBoundArrowsByShape(
  elements: Iterable<DriplElement>
): Map<string, Set<string>> {
  const boundArrowsByShape = new Map<string, Set<string>>();
  for (const el of elements) {
    const boundElements = (
      el as DriplElement & {
        boundElements?: Array<{ id: string; type: 'arrow' | 'text' }>;
      }
    ).boundElements;
    if (!boundElements) continue;
    for (const bound of boundElements) {
      if (bound.type !== 'arrow') continue;
      let arrowSet = boundArrowsByShape.get(el.id);
      if (!arrowSet) {
        arrowSet = new Set();
        boundArrowsByShape.set(el.id, arrowSet);
      }
      arrowSet.add(bound.id);
    }
  }
  return boundArrowsByShape;
}

export interface ElementLookup {
  get(id: string): DriplElement | undefined;
}

export function updateBoundArrows(
  movedElementIds: Set<string>,
  elementsById: ElementLookup,
  boundArrowsByShape: ReadonlyMap<string, ReadonlySet<string>>,
  updates: Map<string, Partial<DriplElement>>
): void {
  const arrowsToUpdate = new Set<string>();
  for (const movedId of movedElementIds) {
    const boundArrows = boundArrowsByShape.get(movedId);
    if (boundArrows) {
      for (const arrowId of boundArrows) {
        arrowsToUpdate.add(arrowId);
      }
    }
  }

  for (const arrowId of arrowsToUpdate) {
    const el = elementsById.get(arrowId);
    if (!el || (el.type !== 'arrow' && el.type !== 'line')) continue;
    const linearEl = el as LinearElement;
    let updatedLinear = linearEl;

    let needsUpdate = false;

    if (linearEl.startBinding && movedElementIds.has(linearEl.startBinding.elementId)) {
      const targetEl = elementsById.get(linearEl.startBinding.elementId);
      if (targetEl) {
        const startPoint = recalculateBinding(
          { elementId: targetEl.id, focus: linearEl.startBinding.fixedPoint.x },
          targetEl
        );
        const relStart = { x: startPoint.x - el.x, y: startPoint.y - el.y };
        if (el.points.length > 0) {
          const newPoints = [...updatedLinear.points];
          newPoints[0] = relStart;
          updatedLinear = { ...updatedLinear, points: newPoints };
          needsUpdate = true;
        }
      }
    }

    if (linearEl.endBinding && movedElementIds.has(linearEl.endBinding.elementId)) {
      const targetEl = elementsById.get(linearEl.endBinding.elementId);
      if (targetEl) {
        const endPoint = recalculateBinding(
          { elementId: targetEl.id, focus: linearEl.endBinding.fixedPoint.x },
          targetEl
        );
        const relEnd = { x: endPoint.x - el.x, y: endPoint.y - el.y };
        if (updatedLinear.points.length > 1) {
          const newPoints = [...updatedLinear.points];
          newPoints[newPoints.length - 1] = relEnd;
          updatedLinear = { ...updatedLinear, points: newPoints };
          needsUpdate = true;
        }
      }
    }

    if (needsUpdate) {
      updates.set(el.id, updatedLinear);
    }
  }
}

export function updateBoundLabels(
  movedElementIds: Set<string>,
  elementsById: ElementLookup,
  updates: Map<string, Partial<DriplElement>>
): void {
  for (const ownerId of movedElementIds) {
    const owner = elementsById.get(ownerId);
    if (!owner) continue;
    const labelIds = new Set<string>();
    if (owner.labelId) labelIds.add(owner.labelId);
    for (const bound of owner.boundElements ?? []) {
      if (bound.type === 'text') labelIds.add(bound.id);
    }
    for (const labelId of labelIds) {
      const label = elementsById.get(labelId);
      if (!label || label.type !== 'text') continue;
      const updatedLabel =
        owner.type === 'arrow' || owner.type === 'line'
          ? updateArrowLabelPosition(owner as LinearElement, label)
          : updateBoundTextPosition(owner, label);
      updates.set(labelId, updatedLabel);
    }
  }
}

export function resolveGestureUpdates(
  previousById: ReadonlyMap<string, DriplElement>,
  primary: ReadonlyMap<string, Partial<DriplElement>>,
  boundArrowsByShape: ReadonlyMap<string, ReadonlySet<string>>,
  options: { includeBoundArrows?: boolean } = {}
): Map<string, Partial<DriplElement>> {
  if (primary.size === 0) return new Map();

  const mergedPrimaries = new Map<string, DriplElement>();
  const view: ElementLookup = {
    get: (id: string) => {
      const patch = primary.get(id);
      if (!patch) return previousById.get(id);
      const cached = mergedPrimaries.get(id);
      if (cached) return cached;
      const previous = previousById.get(id);
      if (!previous) return undefined;
      const merged = { ...previous, ...patch } as DriplElement;
      mergedPrimaries.set(id, merged);
      return merged;
    },
  };
  const movedIds = new Set(primary.keys());
  const bound = new Map<string, Partial<DriplElement>>();
  if (options.includeBoundArrows !== false) {
    updateBoundArrows(movedIds, view, boundArrowsByShape, bound);
  }
  updateBoundLabels(movedIds, view, bound);
  if (bound.size === 0) return new Map(primary);
  const merged = new Map<string, Partial<DriplElement>>(primary);
  for (const [id, partial] of bound) {
    const existing = merged.get(id);
    merged.set(id, existing ? { ...existing, ...partial } : partial);
  }
  return merged;
}
