import { getParentFrameId } from '@dripl/common/frame-membership';
import { useCanvasStore } from '@/lib/store';
import { mutateElement } from '@dripl/element/mutateElement';
import { groupAncestry } from '@/lib/store/selection';
import { collectCopyElements } from './insert-copies';

export function setSelectionLocked(ids: Iterable<string>, locked: boolean) {
  const state = useCanvasStore.getState();
  if (state.readOnly) return false;
  const selected = new Set(ids);
  // Close over outer groups and frame membership, including currently locked members.
  let size = -1;
  while (size !== selected.size) {
    size = selected.size;
    const groups = new Set(
      state.elements
        .filter(element => selected.has(element.id))
        .map(element => groupAncestry(element).at(-1))
        .filter(Boolean)
    );
    for (const element of state.elements) {
      if (element.isDeleted) continue;
      const parent = getParentFrameId(element);
      if (groups.has(groupAncestry(element).at(-1)) || (parent && selected.has(parent)))
        selected.add(element.id);
    }
  }
  const expanded = collectCopyElements(state.elements, selected);
  if (
    !expanded.length ||
    expanded.some(element => {
      const owner = state.elementLocks.get(element.id);
      return owner !== undefined && owner !== state.userId;
    })
  )
    return false;
  const affected = new Set(
    expanded.filter(element => Boolean(element.locked) !== locked).map(element => element.id)
  );
  if (!affected.size) return false;
  state.setElements(
    state.elements.map(element =>
      affected.has(element.id) ? mutateElement(element, { locked }) : element
    )
  );
  state.clearSelection();
  return true;
}
