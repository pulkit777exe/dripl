import type { DriplElement, Point } from '@dripl/common';

export type ElementOverrides = Omit<Partial<DriplElement>, 'type'> & {
  type?: string;
} & Record<string, unknown>;

export function rectangle(id: string, overrides: ElementOverrides = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    ...overrides,
  } as DriplElement;
}

export function bareElement(id: string, overrides: ElementOverrides = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    ...overrides,
  } as DriplElement;
}

export function linear(
  id: string,
  type: 'line' | 'arrow' | 'freedraw',
  worldPoints: Point[],
  overrides: ElementOverrides = {}
): DriplElement {
  const xs = worldPoints.map(p => p.x);
  const ys = worldPoints.map(p => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return {
    id,
    type,
    x: minX,
    y: minY,
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
    points: worldPoints.map(p => ({ x: p.x - minX, y: p.y - minY })),
    ...overrides,
  } as DriplElement;
}

export function baseProps(id: string): Record<string, unknown> {
  return {
    id,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    strokeStyle: 'solid',
    fillStyle: 'hachure',
    seed: 1234,
  };
}
