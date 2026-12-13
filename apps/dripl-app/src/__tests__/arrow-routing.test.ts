import { describe, expect, it } from 'vitest';
import type { DriplElement, Point } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';
import arrowRouting, {
  calculateArrowBinding,
  calculateArrowPath,
  calculateCurvedPath,
  calculateElbowPath,
  calculateStraightPath,
  getArrowheadPoints,
  getDirectionVector,
  recalculateBinding,
  snapToShapeBinding,
  type ArrowheadType,
} from '@/utils/arrow-routing';
import { linear, rectangle } from './helpers/elements';

function rect(id: string, x: number, y: number, width: number, height: number): DriplElement {
  return rectangle(id, { x, y, width, height, strokeWidth: 0 });
}

function coords(points: readonly Point[]): number[] {
  return points.flatMap(point => [point.x, point.y]);
}

function assertFinite(points: readonly Point[]): void {
  for (const value of coords(points)) {
    expect(Number.isFinite(value)).toBe(true);
  }
}

function onPerimeter(
  point: Point,
  bounds: { x: number; y: number; width: number; height: number }
) {
  const e = 1e-9;
  const { x, y, width, height } = bounds;
  const onLeft = Math.abs(point.x - x) <= e;
  const onRight = Math.abs(point.x - (x + width)) <= e;
  const onTop = Math.abs(point.y - y) <= e;
  const onBottom = Math.abs(point.y - (y + height)) <= e;
  const withinX = point.x >= x - e && point.x <= x + width + e;
  const withinY = point.y >= y - e && point.y <= y + height + e;
  return withinX && withinY && (onLeft || onRight || onTop || onBottom);
}

function strictlyInside(
  point: Point,
  bounds: { x: number; y: number; width: number; height: number }
): boolean {
  const e = 1e-9;
  return (
    point.x > bounds.x + e &&
    point.x < bounds.x + bounds.width - e &&
    point.y > bounds.y + e &&
    point.y < bounds.y + bounds.height - e
  );
}

const A: Point = { x: 0, y: 0 };
const B: Point = { x: 100, y: 40 };
const ARROWHEADS: ArrowheadType[] = ['triangle', 'dot', 'bar', 'diamond', 'none'];
const DIRECTIONS: Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
  getDirectionVector(A, B),
  getDirectionVector(B, A),
];

describe('arrow-routing path construction', () => {
  it('straight routing returns exactly the two endpoints, unmodified', () => {
    expect(calculateStraightPath(A, B)).toEqual([A, B]);
  });

  it('curved routing puts the control point on the midpoint when curvature is 0', () => {
    expect(calculateCurvedPath(A, B, 0)).toEqual([A, { x: 50, y: 20 }, B]);
    expect(calculateArrowPath(A, B, { style: 'curved', curvature: 0 })).toEqual([
      A,
      { x: 50, y: 20 },
      B,
    ]);
  });

  it('curved routing defaults to curvature 0.5 and bows perpendicular to the chord', () => {
    const path = calculateCurvedPath(A, B);
    const [start, , end] = path;
    const control = path[1]!;
    expect(start).toEqual(A);
    expect(end).toEqual(B);
    expect(calculateCurvedPath(A, B)).toEqual(calculateCurvedPath(A, B, 0.5));
    expect(control.x).toBeCloseTo(45, 9);
    expect(control.y).toBeCloseTo(32.5, 9);
    const cross = (B.x - A.x) * (control.y - A.y) - (B.y - A.y) * (control.x - A.x);
    expect(Math.abs(cross)).toBeGreaterThan(0);
    assertFinite(calculateCurvedPath(A, B));
    assertFinite(calculateCurvedPath(A, B, 1));
  });

  it('elbow routing turns on the longer axis, and the corner shares one coordinate with each end', () => {
    const horizontal = calculateElbowPath(A, { x: 100, y: 10 });
    expect(horizontal).toEqual([A, { x: 100, y: 0 }, { x: 100, y: 10 }]);
    expect(horizontal[1]!.y).toBe(A.y);

    const vertical = calculateElbowPath(A, { x: 10, y: 100 });
    expect(vertical).toEqual([A, { x: 0, y: 100 }, { x: 10, y: 100 }]);
    expect(vertical[1]!.x).toBe(A.x);
  });

  it('an exact tie between |dx| and |dy| routes vertical-first', () => {
    expect(calculateElbowPath(A, { x: 50, y: 50 })[1]).toEqual({ x: 0, y: 50 });
  });

  it('every style routes from start to end, and an unknown style falls back to straight', () => {
    for (const style of ['straight', 'curved', 'elbow'] as const) {
      const path = calculateArrowPath(A, B, { style });
      expect(path.length).toBeGreaterThanOrEqual(2);
      expect(path[0]).toEqual(A);
      expect(path[path.length - 1]).toEqual(B);
      assertFinite(path);
    }

    const fallback = calculateArrowPath(A, B, {
      style: 'zigzag' as unknown as 'straight',
    });
    expect(fallback).toEqual([A, B]);
  });

  it('routes are symmetric under reversal for straight and elbow, and finite everywhere', () => {
    expect(calculateStraightPath(A, B)).toEqual([...calculateStraightPath(B, A)].reverse());
    const forward = calculateElbowPath(A, B);
    const backward = calculateElbowPath(B, A);
    expect(forward[0]).toEqual(backward[backward.length - 1]);
    expect(forward[forward.length - 1]).toEqual(backward[0]);
    assertFinite(calculateElbowPath(A, B));
    assertFinite(calculateElbowPath({ x: -5, y: -5 }, { x: 5, y: -5 }));
  });

  it('a zero-length arrow produces a defined (if degenerate) straight and elbow path', () => {
    for (const path of [calculateStraightPath(A, A), calculateElbowPath(A, A)]) {
      assertFinite(path);
      expect(path.every(point => point.x === 0 && point.y === 0)).toBe(true);
    }
  });

  it('a zero-length curved arrow stays finite instead of producing a NaN control point', () => {
    const path = calculateCurvedPath(A, A, 0.5);

    expect(path.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    expect(path).toEqual([A, A]);
  });

  it('still curves a non-degenerate arrow, so the guard did not disable curvature', () => {
    const path = calculateCurvedPath(A, B, 0.5);

    expect(path).toHaveLength(3);
    expect(path[0]).toEqual(A);
    expect(path[2]).toEqual(B);
    const midX = (A.x + B.x) / 2;
    const midY = (A.y + B.y) / 2;
    expect(path[1]!.x === midX && path[1]!.y === midY).toBe(false);
  });
});

describe('arrow-routing direction and arrowheads', () => {
  it('the direction vector is a unit vector, and reversing the endpoints negates it', () => {
    const forward = getDirectionVector(A, B);
    const backward = getDirectionVector(B, A);
    expect(Math.hypot(forward.x, forward.y)).toBeCloseTo(1, 12);
    expect(Math.hypot(backward.x, backward.y)).toBeCloseTo(1, 12);
    expect(forward.x).toBeCloseTo(-backward.x, 12);
    expect(forward.y).toBeCloseTo(-backward.y, 12);
  });

  it('a zero-length segment yields a defined unit direction rather than NaN', () => {
    const direction = getDirectionVector(A, A);
    expect(direction).toEqual({ x: 1, y: 0 });
  });

  it('no arrowhead point extends past the tip in the direction of travel', () => {
    const tip: Point = { x: 10, y: 10 };
    for (const type of ARROWHEADS) {
      for (const direction of DIRECTIONS) {
        const points = getArrowheadPoints(tip, direction, type);
        assertFinite(points);
        for (const point of points) {
          if (point.x === tip.x && point.y === tip.y) continue;
          const projection = (point.x - tip.x) * direction.x + (point.y - tip.y) * direction.y;
          expect(projection).toBeLessThanOrEqual(1e-9);
        }
      }
    }
  });

  it('arrowhead geometry scales with `size` and is anchored at the tip', () => {
    const tip: Point = { x: 0, y: 0 };
    const direction: Point = { x: 1, y: 0 };
    const small = getArrowheadPoints(tip, direction, 'triangle', 4);
    const large = getArrowheadPoints(tip, direction, 'triangle', 40);
    expect(small).toHaveLength(3);
    expect(large).toHaveLength(3);
    expect(small[0]).toEqual(tip);
    expect(large[0]).toEqual(tip);
    expect(Math.abs(large[1]!.x - tip.x)).toBeGreaterThan(Math.abs(small[1]!.x - tip.x));
  });

  it('a bar head lies across the tip, not along it', () => {
    const tip: Point = { x: 5, y: 5 };
    const direction = getDirectionVector({ x: 0, y: 0 }, { x: 3, y: 4 });
    const [first, second] = getArrowheadPoints(tip, direction, 'bar', 10);

    expect(first!.x).toBeCloseTo(5 - 4, 9);
    expect(first!.y).toBeCloseTo(5 + 3, 9);
    expect(second!.x).toBeCloseTo(5 + 4, 9);
    expect(second!.y).toBeCloseTo(5 - 3, 9);
    expect((first!.x - second!.x) * direction.x + (first!.y - second!.y) * direction.y).toBeCloseTo(
      0,
      9
    );
  });

  it('a dot head is the tip alone, and `none` draws nothing', () => {
    expect(getArrowheadPoints({ x: 1, y: 2 }, { x: 1, y: 0 }, 'dot')).toEqual([{ x: 1, y: 2 }]);
    expect(getArrowheadPoints({ x: 1, y: 2 }, { x: 1, y: 0 }, 'none')).toEqual([]);
    expect(getArrowheadPoints({ x: 1, y: 2 }, { x: 1, y: 0 }, 'unknown' as ArrowheadType)).toEqual(
      []
    );
  });
});

describe('arrow-routing binding to a shape', () => {
  const target = rect('target', 100, 100, 200, 100);
  const bounds = getElementBounds(target);

  it('an arrow endpoint near an edge anchor snaps onto the perimeter', () => {
    const snapped = snapToShapeBinding({ x: 105, y: 150 }, target);
    expect(snapped).toEqual({ x: 100, y: 150 });
    expect(onPerimeter(snapped, bounds)).toBe(true);
    expect(strictlyInside(snapped, bounds)).toBe(false);
  });

  it('snapping picks the *nearest* anchor, not the first within threshold', () => {
    const nearRight = snapToShapeBinding({ x: 296, y: 140 }, target);
    expect(nearRight).toEqual({ x: 300, y: 150 });
    const nearBottom = snapToShapeBinding({ x: 195, y: 196 }, target);
    expect(nearBottom).toEqual({ x: 200, y: 200 });
  });

  it('an endpoint further than the threshold is left alone', () => {
    const far = { x: 0, y: 0 };
    expect(snapToShapeBinding(far, target)).toEqual(far);
    expect(snapToShapeBinding({ x: 100, y: 100 }, target, 1000)).not.toEqual({
      x: 100,
      y: 100,
    });
  });

  it('a zero-size target snaps to its own origin and never yields NaN', () => {
    const dot = rect('dot', 50, 50, 0, 0);
    const snapped = snapToShapeBinding({ x: 55, y: 50 }, dot);
    assertFinite([snapped]);
    expect(snapped).toEqual({ x: 50, y: 50 });
    const dotBounds = getElementBounds(dot);
    expect(onPerimeter(snapped, dotBounds)).toBe(true);
  });

  it('binding reports a focus on the edge the arrow points at', () => {
    const right = calculateArrowBinding({ x: 1000, y: 150 }, target);
    expect(right).toEqual({ elementId: 'target', focus: 0.5 });
    const above = calculateArrowBinding({ x: 250, y: -1000 }, target);
    expect(above?.focus).toBeCloseTo(0.375, 12);
    const below = calculateArrowBinding({ x: 250, y: 1000 }, target);
    expect(below?.focus).toBeCloseTo(0.625, 12);
  });

  it('focus is clamped to 0-1 however far the arrow overshoots', () => {
    for (const arrowEnd of [
      { x: 1e6, y: 1e6 },
      { x: -1e6, y: -1e6 },
      { x: 1e9, y: 150 },
      { x: 200, y: -1e9 },
    ]) {
      const binding = calculateArrowBinding(arrowEnd, target);
      expect(binding).not.toBeNull();
      expect(binding!.focus).toBeGreaterThanOrEqual(0);
      expect(binding!.focus).toBeLessThanOrEqual(1);
      const point = recalculateBinding(binding!, target);
      assertFinite([point]);
      expect(onPerimeter(point, bounds)).toBe(true);
    }
  });

  it('an arrow that stops at the target centre still binds without NaN', () => {
    const binding = calculateArrowBinding({ x: 200, y: 150 }, target);
    assertFinite([{ x: binding!.focus, y: 0 }]);
    expect(binding).toEqual({ elementId: 'target', focus: 0.5 });
    const point = recalculateBinding(binding!, target);
    expect(onPerimeter(point, bounds)).toBe(true);
  });

  it('a zero-height target collapses the horizontal-edge focus to 0.5', () => {
    const flat = rect('flat', 0, 0, 200, 0);
    for (const arrowEnd of [
      { x: 1000, y: 40 },
      { x: -1000, y: 40 },
    ]) {
      const binding = calculateArrowBinding(arrowEnd, flat);
      expect(binding).toEqual({ elementId: 'flat', focus: 0.5 });
      const point = recalculateBinding(binding!, flat);
      assertFinite([point]);
      expect(onPerimeter(point, getElementBounds(flat))).toBe(true);
    }
  });

  it('a zero-width target collapses the vertical-edge focus to 0.5', () => {
    const sliver = rect('sliver', 0, 0, 0, 200);
    for (const arrowEnd of [
      { x: 40, y: 1000 },
      { x: 40, y: -1000 },
    ]) {
      const binding = calculateArrowBinding(arrowEnd, sliver);
      expect(binding).toEqual({ elementId: 'sliver', focus: 0.5 });
      assertFinite([recalculateBinding(binding!, sliver)]);
    }
  });

  it('recalculating a binding lands on the perimeter for every focus', () => {
    for (let focus = 0; focus <= 1.0001; focus += 0.05) {
      const point = recalculateBinding({ elementId: 'target', focus }, target);
      assertFinite([point]);
      expect(onPerimeter(point, bounds)).toBe(true);
      expect(strictlyInside(point, bounds)).toBe(false);
    }
  });

  it('each focus quarter maps to the edge it names', () => {
    const top = recalculateBinding({ elementId: 'target', focus: 0.1 }, target);
    expect(top.x).toBeCloseTo(bounds.x + 0.4 * bounds.width, 9);
    expect(top.y).toBeCloseTo(bounds.y, 9);

    const right = recalculateBinding({ elementId: 'target', focus: 0.3 }, target);
    expect(right.x).toBeCloseTo(bounds.x + bounds.width, 9);
    expect(right.y).toBeCloseTo(bounds.y + 0.2 * bounds.height, 9);

    const bottom = recalculateBinding({ elementId: 'target', focus: 0.6 }, target);
    expect(bottom.x).toBeCloseTo(bounds.x + 0.4 * bounds.width, 9);
    expect(bottom.y).toBeCloseTo(bounds.y + bounds.height, 9);

    const left = recalculateBinding({ elementId: 'target', focus: 0.9 }, target);
    expect(left.x).toBeCloseTo(bounds.x, 9);
    expect(left.y).toBeCloseTo(bounds.y + 0.6 * bounds.height, 9);
  });

  it('binding then recalculating is symmetric for A→B and B→A', () => {
    const source = rect('source', 0, 0, 100, 100);
    const sourceBounds = getElementBounds(source);
    const endpoints = [
      { x: 50, y: -50 },
      { x: 50, y: 250 },
      { x: -50, y: 150 },
      { x: 350, y: 150 },
      { x: 200, y: 200 },
      { x: 2000, y: 1000 },
    ];

    for (const endpoint of endpoints) {
      const forward = calculateArrowBinding(endpoint, target);
      const backward = calculateArrowBinding({ x: 150, y: 50 }, source);
      expect(forward).not.toBeNull();
      expect(backward).not.toBeNull();
      const head = recalculateBinding(forward!, target);
      const tail = recalculateBinding(backward!, source);
      expect(onPerimeter(head, bounds)).toBe(true);
      expect(onPerimeter(tail, sourceBounds)).toBe(true);
      expect(head).not.toEqual(tail);
      assertFinite([head, tail]);
    }
  });

  it('binding follows a path element by its points, not by its x/y', () => {
    const arrow = linear(
      'arrow-1',
      'arrow',
      [
        { x: 500, y: 500 },
        { x: 500, y: 700 },
      ],
      { strokeWidth: 0 }
    );
    const arrowBounds = getElementBounds(arrow);
    expect(arrowBounds).toEqual({ x: 486, y: 486, width: 28, height: 228 });

    const binding = calculateArrowBinding({ x: 2000, y: 560 }, arrow);
    const point = recalculateBinding(binding!, arrow);
    assertFinite([point]);
    expect(onPerimeter(point, arrowBounds)).toBe(true);
    expect(point.x).toBeCloseTo(arrowBounds.x + arrowBounds.width, 9);
    expect(point.y).toBeGreaterThan(arrowBounds.y);
    expect(point.y).toBeLessThan(arrowBounds.y + arrowBounds.height);
  });
});

describe('arrow-routing public surface', () => {
  it('the default export exposes exactly the routing functions the renderer imports', () => {
    expect(Object.keys(arrowRouting).sort()).toEqual([
      'calculateArrowBinding',
      'calculateArrowPath',
      'getArrowheadPoints',
      'getDirectionVector',
      'recalculateBinding',
      'snapToShapeBinding',
    ]);
    for (const value of Object.values(arrowRouting)) {
      expect(typeof value).toBe('function');
    }
  });
});
