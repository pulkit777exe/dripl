import { describe, expect, it } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { snapSelection } from '@/lib/canvas/object-snap';

const target = (id: string, x: number, y: number): DriplElement => ({
  id,
  type: 'rectangle',
  x,
  y,
  width: 100,
  height: 100,
  strokeWidth: 0,
});
describe('object snapping', () => {
  const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  it('aligns to an object edge within tolerance', () => {
    const result = snapSelection(bounds, [target('other', 200, 200)], 98, 200, 5);
    expect(result.dx).toBe(100);
    expect(result.guides.some(guide => guide.axis === 'x')).toBe(true);
  });
  it('centers between neighboring objects with equal gaps', () => {
    const result = snapSelection(
      bounds,
      [target('left', 0, 0), target('right', 300, 0)],
      153,
      0,
      6
    );
    expect(result.dx).toBe(150);
    expect(
      result.guides
        .filter(guide => guide.axis === 'y')
        .some(guide => guide.from === 100 && guide.to === 150)
    ).toBe(true);
  });
  it('preserves a constrained axis and ignores distant objects', () => {
    const result = snapSelection(bounds, [target('other', 200, 200)], 98, 203, 5, true, false);
    expect(result.dx).toBe(98);
    expect(result.dy).toBe(200);
    expect(result.guides.some(guide => guide.axis === 'x')).toBe(false);
  });
});

it('repeats an existing gap after two aligned shapes', () => {
  const result = snapSelection(
    { minX: 0, minY: 0, maxX: 100, maxY: 100 },
    [target('first', 0, 0), target('second', 145, 0)],
    293,
    0,
    6
  );
  expect(result.dx).toBe(290);
  expect(result.guides).toContainEqual({ axis: 'y', at: 50, from: 100, to: 145 });
});
