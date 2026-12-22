import { describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { setSelectionLocked } from '@/lib/canvas/locking';
import type { DriplElement } from '@dripl/common';

const rect = (id: string, groupId?: string): DriplElement => ({
  id,
  groupId,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
});
describe('selection locks', () => {
  it('locks and unlocks a whole group in one undoable operation', () => {
    useCanvasStore.setState({
      readOnly: false,
      userId: 'me',
      elementLocks: new Map(),
      past: [],
      future: [],
    });
    const state = useCanvasStore.getState();
    state.setElements([rect('a', 'group'), rect('b', 'group')], { skipHistory: true });
    expect(setSelectionLocked(['a'], true)).toBe(true);
    expect(useCanvasStore.getState().elements.every(element => element.locked)).toBe(true);
    expect(setSelectionLocked(['b'], false)).toBe(true);
    expect(useCanvasStore.getState().elements.every(element => !element.locked)).toBe(true);
    state.undo();
    expect(useCanvasStore.getState().elements.every(element => element.locked)).toBe(true);
  });
  it('refuses a group lock if a peer owns any member', () => {
    useCanvasStore.setState({
      readOnly: false,
      userId: 'me',
      elementLocks: new Map([['b', 'other']]),
      past: [],
      future: [],
    });
    useCanvasStore
      .getState()
      .setElements([rect('a', 'group'), rect('b', 'group')], { skipHistory: true });
    expect(setSelectionLocked(['a'], true)).toBe(false);
    expect(useCanvasStore.getState().elements.some(element => element.locked)).toBe(false);
  });
});
