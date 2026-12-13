import type { DriplElement } from '@dripl/common';

export type SceneMix = 'rectangles' | 'mixed';

const CELL_W = 140;
const CELL_H = 100;

function base(index: number, overrides: Partial<DriplElement>): DriplElement {
  return {
    id: `el-${index}`,
    type: 'rectangle',
    x: (index % 100) * CELL_W,
    y: Math.floor(index / 100) * CELL_H,
    width: 100,
    height: 70,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    fillStyle: 'hachure',
    version: 1,
    versionNonce: index + 1,
    seed: index + 1,
    ...overrides,
  } as DriplElement;
}

export function makeScene(count: number, mix: SceneMix = 'mixed'): DriplElement[] {
  return Array.from({ length: count }, (_, index) => {
    const column = index % 100;
    const row = Math.floor(index / 100);
    const x = column * CELL_W;
    const y = row * CELL_H;

    if (mix === 'rectangles') {
      return base(index, { x, y });
    }

    switch (index % 10) {
      case 0:
      case 1:
      case 2:
      case 3:
      case 4:
      case 5:
        return base(index, { x, y, backgroundColor: '#dbe4ff', fillStyle: 'hachure' });
      case 6:
        return base(index, { x, y, type: 'ellipse', backgroundColor: '#ffe4d6' });
      case 7:
        return base(index, { x, y, type: 'diamond', backgroundColor: '#e2f7d0' });
      case 8:
        return base(index, {
          x,
          y,
          type: 'arrow',
          width: 120,
          height: 40,
          points: [
            { x: 0, y: 0 },
            { x: 60, y: 30 },
            { x: 120, y: 5 },
          ],
        } as Partial<DriplElement>);
      default:
        return base(index, {
          x,
          y,
          type: 'text',
          width: 110,
          height: 40,
          text: `label ${index}`,
          fontSize: 14,
          fontFamily: 'Inter',
        } as Partial<DriplElement>);
    }
  });
}

export function withVersion(element: DriplElement, version: number, dx: number): DriplElement {
  return { ...element, version, x: element.x + dx } as DriplElement;
}
