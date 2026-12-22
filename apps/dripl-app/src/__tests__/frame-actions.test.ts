import { expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { unwrapFrame } from '@/lib/canvas/frame-actions';
import type { DriplElement } from '@dripl/common';

it('unwraps the frame without deleting its contents and undo restores membership', () => {
  const frame: DriplElement = { id: 'frame', type: 'frame', x: 0, y: 0, width: 200, height: 200 };
  const child: DriplElement = {
    id: 'child',
    type: 'rectangle',
    x: 20,
    y: 20,
    width: 40,
    height: 40,
    frameId: 'frame',
  };
  useCanvasStore.setState({ readOnly: false, elementLocks: new Map(), past: [], future: [] });
  const store = useCanvasStore.getState();
  store.setElements([frame, child], { skipHistory: true });
  expect(unwrapFrame('frame')).toBe(true);
  expect(useCanvasStore.getState().elements.map(element => element.id)).toEqual(['child']);
  expect(useCanvasStore.getState().elementsById.get('child')?.frameId).toBeUndefined();
  store.undo();
  expect(useCanvasStore.getState().elementsById.get('child')?.frameId).toBe('frame');
});
