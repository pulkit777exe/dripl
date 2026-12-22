import { describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { editLinearVertices } from '@/lib/canvas/linear-actions';
import type { LinearElement } from '@dripl/common';

const path: LinearElement = {
  id: 'path',
  type: 'line',
  x: 0,
  y: 0,
  width: 300,
  height: 100,
  points: [
    { x: 0, y: 0 },
    { x: 100, y: 100 },
    { x: 200, y: 0 },
    { x: 300, y: 100 },
  ],
};
function seed() {
  useCanvasStore.setState({ readOnly: false, elementLocks: new Map(), past: [], future: [] });
  useCanvasStore.getState().setElements([path], { skipHistory: true });
}
describe('multiple linear vertices', () => {
  it('deletes two intermediate vertices in one operation and undoes the edit', () => {
    seed();
    expect(editLinearVertices('path', new Set([1, 2]), 'delete')).toBe(true);
    expect((useCanvasStore.getState().elements[0] as LinearElement).points).toEqual([
      path.points[0],
      path.points[3],
    ]);
    useCanvasStore.getState().undo();
    expect((useCanvasStore.getState().elements[0] as LinearElement).points).toEqual(path.points);
  });
  it('moves selected intermediate vertices without moving endpoints', () => {
    seed();
    expect(editLinearVertices('path', new Set([1, 2]), 'move', 10, 0)).toBe(true);
    expect((useCanvasStore.getState().elements[0] as LinearElement).points).toEqual([
      { x: 0, y: 0 },
      { x: 110, y: 100 },
      { x: 210, y: 0 },
      { x: 300, y: 100 },
    ]);
  });
});
