import type { DriplElement, LinearElement, Point } from '@dripl/common';
import { repairBindings as repairBindingsCommon } from '@dripl/common/arrow-binding';
import {
  bindArrowToElement,
  findBindableElementAtPoint,
  unbindAffectedByDeletion,
  unbindArrowFromElement,
} from '@/utils/arrow-binding';
import { calculateArrowBinding } from '@/utils/arrow-routing';
import {
  buildBoundArrowsByShape,
  resolveGestureUpdates,
  updateBoundArrows,
  updateBoundLabels,
  type ElementLookup,
} from '@/lib/canvas/binding-sync';
import {
  bindCommittedArrow,
  detectArrowBindings,
  type ArrowBindingMatch,
  type DetectedArrowBindings,
} from '@/lib/draw/tool-state';

export type { ArrowBindingMatch, DetectedArrowBindings, ElementLookup };



export function detectBindingsForDrawnArrow(
  preview: DriplElement,
  elements: DriplElement[],
  bindMode: 'orbit' | 'inside'
): DetectedArrowBindings {
  return detectArrowBindings(preview, elements, bindMode);
}

export function commitDrawnArrowBindings(
  committed: DriplElement,
  startMatch: ArrowBindingMatch | null,
  endMatch: ArrowBindingMatch | null,
  elements: DriplElement[]
): DriplElement[] {
  return bindCommittedArrow(committed, startMatch, endMatch, elements);
}


export interface ArrowDrawingBindingHover {
  hoveredBindingId: string | null;
  startPointBindingId: string | null;
}

export function detectArrowDrawingBindingHover(
  draftElement: DriplElement | null | undefined,
  elements: DriplElement[],
  threshold: number = 20
): ArrowDrawingBindingHover {
  if (
    !draftElement ||
    !('points' in draftElement) ||
    !Array.isArray(draftElement.points) ||
    draftElement.points.length < 2
  ) {
    return { hoveredBindingId: null, startPointBindingId: null };
  }

  const points = draftElement.points as Array<{ x: number; y: number }>;
  const endPoint = points[points.length - 1];
  const startPoint = points[0];

  let hoveredBindingId: string | null = null;
  let startPointBindingId: string | null = null;

  if (endPoint) {
    const globalEndPoint = { x: draftElement.x + endPoint.x, y: draftElement.y + endPoint.y };
    const nearbyShape = findBindableElementAtPoint(globalEndPoint, elements, draftElement.id, threshold);
    hoveredBindingId = nearbyShape?.id ?? null;
  }

  if (startPoint) {
    const globalStartPoint = { x: draftElement.x + startPoint.x, y: draftElement.y + startPoint.y };
    const nearbyStartShape = findBindableElementAtPoint(
      globalStartPoint,
      elements,
      draftElement.id,
      threshold
    );
    startPointBindingId = nearbyStartShape?.id ?? null;
  }

  return { hoveredBindingId, startPointBindingId };
}


export function buildBoundArrowIndex(
  elements: Iterable<DriplElement>
): Map<string, Set<string>> {
  return buildBoundArrowsByShape(elements);
}

export function resolveGestureBindingUpdates(
  previousById: ReadonlyMap<string, DriplElement>,
  primary: ReadonlyMap<string, Partial<DriplElement>>,
  boundArrowsByShape: ReadonlyMap<string, ReadonlySet<string>>,
  options: { includeBoundArrows?: boolean } = {}
): Map<string, Partial<DriplElement>> {
  return resolveGestureUpdates(previousById, primary, boundArrowsByShape, options);
}

export function syncBoundArrowsAfterMove(
  movedElementIds: Set<string>,
  elementsById: ElementLookup,
  boundArrowsByShape: ReadonlyMap<string, ReadonlySet<string>>,
  updates: Map<string, Partial<DriplElement>>
): void {
  updateBoundArrows(movedElementIds, elementsById, boundArrowsByShape, updates);
}

export function syncBoundLabelsAfterMove(
  movedElementIds: Set<string>,
  elementsById: ElementLookup,
  updates: Map<string, Partial<DriplElement>>
): void {
  updateBoundLabels(movedElementIds, elementsById, updates);
}


export interface EndpointDragBindingResult {
  updatedArrow: LinearElement;
  shapeSideUpdates: Map<string, Partial<DriplElement>>;
  hoveredBindingId: string | null;
}

function collectShapeSideBindingUpdates(
  before: readonly DriplElement[],
  after: readonly DriplElement[],
  excludeId: string
): Map<string, Partial<DriplElement>> {
  const previous = new Map(before.map((e) => [e.id, e]));
  const updates = new Map<string, Partial<DriplElement>>();
  for (const element of after) {
    if (element.id === excludeId) continue;
    if (previous.get(element.id) === element) continue;
    updates.set(element.id, element);
  }
  return updates;
}

export function resolveEndpointDragBinding(params: {
  arrow: LinearElement;
  startOrEnd: 'start' | 'end';
  target: Point;
  elements: DriplElement[];
  threshold?: number;
}): EndpointDragBindingResult {
  const { arrow, startOrEnd, target, elements, threshold = 20 } = params;

  const liveArrow = elements.find((e) => e.id === arrow.id) as LinearElement | undefined;
  const arrowWithLiveBinding = {
    ...arrow,
    startBinding: liveArrow ? liveArrow.startBinding : arrow.startBinding,
    endBinding: liveArrow ? liveArrow.endBinding : arrow.endBinding,
  } as LinearElement;
  const currentBinding =
    startOrEnd === 'start'
      ? arrowWithLiveBinding.startBinding
      : arrowWithLiveBinding.endBinding;
  const nearbyShape = findBindableElementAtPoint(target, elements, arrow.id, threshold);

  if (nearbyShape) {
    if (!currentBinding || currentBinding.elementId !== nearbyShape.id) {
      let newElements = currentBinding
        ? unbindArrowFromElement(arrowWithLiveBinding, startOrEnd, elements)
        : elements;
      const binding = calculateArrowBinding(target, nearbyShape);
      if (binding) {
        newElements = bindArrowToElement(
          arrowWithLiveBinding,
          nearbyShape.id,
          startOrEnd,
          { x: binding.focus, y: 0.5 },
          'orbit',
          newElements
        );
        const boundArrow = newElements.find((e) => e.id === arrow.id) as LinearElement | undefined;
        if (boundArrow) {
          return {
            updatedArrow: boundArrow,
            shapeSideUpdates: collectShapeSideBindingUpdates(elements, newElements, arrow.id),
            hoveredBindingId: nearbyShape.id,
          };
        }
      }
    }
    return {
      updatedArrow: arrowWithLiveBinding,
      shapeSideUpdates: new Map(),
      hoveredBindingId: nearbyShape.id,
    };
  }

  if (currentBinding) {
    const newElements = unbindArrowFromElement(
      arrowWithLiveBinding,
      startOrEnd,
      elements
    );
    const unboundArrow = newElements.find((e) => e.id === arrow.id) as LinearElement | undefined;
    return {
      updatedArrow: unboundArrow ?? arrow,
      shapeSideUpdates: collectShapeSideBindingUpdates(elements, newElements, arrow.id),
      hoveredBindingId: null,
    };
  }

  return {
    updatedArrow: arrowWithLiveBinding,
    shapeSideUpdates: new Map(),
    hoveredBindingId: null,
  };
}


export function unbindBindingsForDeletion(
  deletedIds: Iterable<string>,
  elements: DriplElement[],
  elementsById?: ReadonlyMap<string, DriplElement>
): DriplElement[] {
  const idSet = deletedIds instanceof Set ? deletedIds : new Set(deletedIds);

  let nextElements = unbindAffectedByDeletion([...idSet], elements);

  for (const id of idSet) {
    const el = elementsById?.get(id) ?? elements.find(e => e.id === id);
    if (el && (el.type === 'arrow' || el.type === 'line')) {
      nextElements = unbindArrowFromElement(el as LinearElement, 'start', nextElements);
      const updated = nextElements.find(e => e.id === id) as LinearElement | undefined;
      if (updated) {
        nextElements = unbindArrowFromElement(updated, 'end', nextElements);
      }
    }
  }

  return nextElements;
}

export function repairDanglingBindings(elements: DriplElement[]): DriplElement[] {
  return repairBindingsCommon(elements);
}


export {
  bindArrowToElement,
  findBindableElementAtPoint,
  unbindAffectedByDeletion,
  unbindArrowFromElement,
};

export {
  detectArrowBindings,
  bindCommittedArrow,
  buildBoundArrowsByShape,
  resolveGestureUpdates,
  updateBoundArrows,
  updateBoundLabels,
};
