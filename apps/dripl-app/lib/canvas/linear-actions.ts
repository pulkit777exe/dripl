import { elementLocalPointToWorld } from '@dripl/math/intersection';
import { mutateElement } from '@dripl/element/mutateElement';
import { useCanvasStore } from '@/lib/store';
import { canTransformElement } from '@/lib/store/selection';
import { buildBoundArrowsByShape, resolveGestureUpdates } from './binding-sync';

export function deleteLinearVertex(id: string, index: number) {
  return editLinearVertices(id, new Set([index]), 'delete');
}

export function editLinearVertices(
  id: string,
  indices: ReadonlySet<number>,
  action: 'delete' | 'move' | 'duplicate',
  dx = 0,
  dy = 0
) {
  const state = useCanvasStore.getState();
  const element = state.elementsById.get(id);
  if (
    state.readOnly ||
    !element ||
    (element.type !== 'line' && element.type !== 'arrow') ||
    element.arrowStyle === 'elbow' ||
    !canTransformElement(element, state.elementLocks, state.userId) ||
    (action === 'duplicate' && element.points.length + indices.size > 10000) ||
    !indices.size ||
    [...indices].some(index => index <= 0 || index >= element.points.length - 1)
  )
    return false;
  const points = element.points.flatMap((point, index) => {
    const world = elementLocalPointToWorld(element, point);
    if (!indices.has(index)) return [world];
    if (action === 'delete') return [];
    const moved = { x: world.x + dx, y: world.y + dy };
    return action === 'duplicate' ? [world, moved] : [moved];
  });
  const x = Math.min(...points.map(point => point.x)),
    y = Math.min(...points.map(point => point.y));
  const patch = {
    x,
    y,
    angle: 0,
    width: Math.max(1, Math.max(...points.map(point => point.x)) - x),
    height: Math.max(1, Math.max(...points.map(point => point.y)) - y),
    points: points.map(point => ({ x: point.x - x, y: point.y - y })),
  };
  const changes = resolveGestureUpdates(
    state.elementsById,
    new Map([[id, patch]]),
    buildBoundArrowsByShape(state.elements)
  );
  if (
    [...changes.keys()].some(key => {
      const target = state.elementsById.get(key);
      return target && !canTransformElement(target, state.elementLocks, state.userId);
    })
  )
    return false;
  state.setElements(
    state.elements.map(item => {
      const update = changes.get(item.id);
      return update ? mutateElement(item, update, { clearUndefined: true }) : item;
    })
  );
  return true;
}
