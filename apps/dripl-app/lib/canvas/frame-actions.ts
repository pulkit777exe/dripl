import { useCanvasStore } from '@/lib/store';
import { canTransformElement } from '@/lib/store/selection';
import { getParentFrameId } from '@dripl/common/frame-membership';
import { MAX_SCENE_ELEMENTS, type FrameElement } from '@dripl/common';
import { mutateElement } from '@dripl/element/mutateElement';
import { collectCopyElements } from './insert-copies';

export function wrapSelectionInFrame() {
  const state = useCanvasStore.getState();
  if (state.readOnly || state.elements.length >= MAX_SCENE_ELEMENTS) return false;
  const ids = state.expandSelectionWithGroups(state.selectedIds, state.elements);
  const members = collectCopyElements(state.elements, ids);
  if (
    !members.length ||
    members.some(
      element =>
        element.type === 'frame' ||
        getParentFrameId(element) ||
        !canTransformElement(element, state.elementLocks, state.userId)
    )
  )
    return false;
  const bounds = state.getSelectionBounds(new Set(members.map(element => element.id)), members);
  if (!bounds) return false;
  const padding = 24;
  const frame: FrameElement = {
    id: crypto.randomUUID(),
    type: 'frame',
    x: bounds.minX - padding,
    y: bounds.minY - padding,
    width: bounds.maxX - bounds.minX + padding * 2,
    height: bounds.maxY - bounds.minY + padding * 2,
    title: 'Frame',
    strokeColor: '#808080',
    backgroundColor: 'transparent',
    strokeWidth: 1,
    opacity: 1,
  };
  const memberIds = new Set(members.map(element => element.id));
  state.setElements([
    ...state.elements.map(element =>
      memberIds.has(element.id) ? mutateElement(element, { frameId: frame.id }) : element
    ),
    frame,
  ]);
  state.setSelectedIds(new Set([frame.id, ...memberIds]));
  return true;
}

/** Removes the frame boundary and keeps its contents, in one undoable scene edit. */
export function unwrapFrame(frameId: string): boolean {
  const state = useCanvasStore.getState();
  const frame = state.elementsById.get(frameId);
  if (
    state.readOnly ||
    frame?.type !== 'frame' ||
    !canTransformElement(frame, state.elementLocks, state.userId)
  )
    return false;
  const members = state.elements.filter(
    element => !element.isDeleted && getParentFrameId(element) === frameId
  );
  if (members.some(element => !canTransformElement(element, state.elementLocks, state.userId)))
    return false;
  const ids = new Set(members.map(element => element.id));
  state.setElements(
    state.elements
      .filter(element => element.id !== frameId)
      .map(element =>
        ids.has(element.id)
          ? mutateElement(
              element,
              {
                frameId: undefined,
                ...(element.groupId === `frame-${frameId}` ? { groupId: undefined } : {}),
              },
              { clearUndefined: true }
            )
          : element
      )
  );
  state.setSelectedIds(ids);
  return true;
}
