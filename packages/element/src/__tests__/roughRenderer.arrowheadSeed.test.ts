import { describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';
import type { Drawable } from 'roughjs/bin/core';

import { renderRoughElement } from '../rough-renderer';

interface Geometry {
  shape: string;
  sets: unknown;
}

const context = {
  save: () => undefined,
  restore: () => undefined,
  translate: () => undefined,
  rotate: () => undefined,
  scale: () => undefined,
  setTransform: () => undefined,
  setLineDash: () => undefined,
  fillRect: () => undefined,
  strokeRect: () => undefined,
  drawImage: () => undefined,
  fillText: () => undefined,
  measureText: () => ({ width: 0 }),
  globalAlpha: 1,
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  font: '',
  textAlign: 'left',
  textBaseline: 'alphabetic',
  globalCompositeOperation: 'source-over',
} as unknown as CanvasRenderingContext2D;

function arrow(overrides: Partial<DriplElement> = {}): DriplElement {
  return {
    id: 'arrow-1',
    type: 'arrow',
    x: 0,
    y: 0,
    width: 100,
    height: 40,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    points: [
      { x: 0, y: 0 },
      { x: 50, y: 20 },
      { x: 100, y: 40 },
    ],
    arrowHeads: { start: 'none', end: 'triangle' },
    ...overrides,
  } as DriplElement;
}

function render(element: DriplElement): Geometry[] {
  const drawn: Drawable[] = [];
  const rc = {
    draw: (drawable: Drawable) => {
      drawn.push(drawable);
    },
  } as unknown as Parameters<typeof renderRoughElement>[0];

  renderRoughElement(rc, context, element, [], 'light');

  return drawn.map(d => ({ shape: d.shape, sets: JSON.parse(JSON.stringify(d.sets)) }));
}

describe('arrowhead determinism', () => {
  it('does not reach for Math.random when rendering an arrow', () => {
    const random = vi.spyOn(Math, 'random');

    render(arrow());

    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it('produces identical geometry across two renders of the same arrow', () => {
    expect(render(arrow())).toEqual(render(arrow()));
  });

  it('keeps geometry stable across a version bump, which is what eviction causes', () => {
    const first = render(arrow({ version: 1 }));
    const second = render(arrow({ version: 2 }));
    expect(second).toEqual(first);
  });

  it('still varies geometry between different arrows', () => {
    expect(render(arrow({ id: 'arrow-a' }))).not.toEqual(render(arrow({ id: 'arrow-b' })));
  });

  it('honours an explicit seed and derives a stable one when absent', () => {
    const explicit = render(arrow({ seed: 12345 }));
    expect(render(arrow({ seed: 12345 }))).toEqual(explicit);
    expect(render(arrow({ seed: 99999 }))).not.toEqual(explicit);

    const unseeded = render(arrow());
    expect(render(arrow())).toEqual(unseeded);
  });

  it('emits more than one drawable, so the arrowhead is actually covered', () => {
    const shapes = render(arrow()).map(g => g.shape);
    expect(shapes.length).toBeGreaterThanOrEqual(2);
    expect(shapes).toContain('linearPath');
    expect(shapes).toContain('polygon');
  });
});
