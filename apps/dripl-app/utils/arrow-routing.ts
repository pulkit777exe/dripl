import type { Point, DriplElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';

export type ArrowStyle = 'straight' | 'curved' | 'elbow';
export type ArrowheadType = 'triangle' | 'dot' | 'bar' | 'diamond' | 'none';

export interface ArrowRoutingOptions {
  style: ArrowStyle;
  curvature?: number;
  startArrowhead?: ArrowheadType;
  endArrowhead?: ArrowheadType;
  snapToShape?: boolean;
  sourceElement?: DriplElement;
  targetElement?: DriplElement;
}

export function calculateStraightPath(start: Point, end: Point): Point[] {
  return [start, end];
}

export function calculateCurvedPath(start: Point, end: Point, curvature: number = 0.5): Point[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;

  const length = Math.sqrt(dx * dx + dy * dy);
  if (length === 0) return [start, end];
  const offsetX = (-dy / length) * length * curvature * 0.25;
  const offsetY = (dx / length) * length * curvature * 0.25;

  const controlPoint: Point = {
    x: midX + offsetX,
    y: midY + offsetY,
  };

  return [start, controlPoint, end];
}

export function calculateElbowPath(start: Point, end: Point): Point[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  const goHorizontalFirst = Math.abs(dx) > Math.abs(dy);

  if (goHorizontalFirst) {
    return [start, { x: end.x, y: start.y }, end];
  } else {
    return [start, { x: start.x, y: end.y }, end];
  }
}

export function calculateArrowPath(
  start: Point,
  end: Point,
  options: ArrowRoutingOptions
): Point[] {
  switch (options.style) {
    case 'straight':
      return calculateStraightPath(start, end);
    case 'curved':
      return calculateCurvedPath(start, end, options.curvature ?? 0.5);
    case 'elbow':
      return calculateElbowPath(start, end);
    default:
      return calculateStraightPath(start, end);
  }
}

export function getArrowheadPoints(
  tip: Point,
  direction: Point,
  type: ArrowheadType,
  size: number = 10
): Point[] {
  switch (type) {
    case 'triangle': {
      const base = {
        x: tip.x - direction.x * size,
        y: tip.y - direction.y * size,
      };
      const perpX = -direction.y;
      const perpY = direction.x;
      return [
        tip,
        {
          x: base.x + perpX * size * 0.5,
          y: base.y + perpY * size * 0.5,
        },
        {
          x: base.x - perpX * size * 0.5,
          y: base.y - perpY * size * 0.5,
        },
      ];
    }

    case 'dot': {
      return [tip];
    }

    case 'bar': {
      const perpX = -direction.y;
      const perpY = direction.x;
      return [
        {
          x: tip.x + perpX * size * 0.5,
          y: tip.y + perpY * size * 0.5,
        },
        {
          x: tip.x - perpX * size * 0.5,
          y: tip.y - perpY * size * 0.5,
        },
      ];
    }

    case 'diamond': {
      const base = {
        x: tip.x - direction.x * size * 0.5,
        y: tip.y - direction.y * size * 0.5,
      };
      const perpX = -direction.y;
      const perpY = direction.x;
      return [
        tip,
        {
          x: base.x + perpX * size * 0.5,
          y: base.y + perpY * size * 0.5,
        },
        {
          x: tip.x - direction.x * size,
          y: tip.y - direction.y * size,
        },
        {
          x: base.x - perpX * size * 0.5,
          y: base.y - perpY * size * 0.5,
        },
      ];
    }

    case 'none':
    default:
      return [];
  }
}

export function getDirectionVector(start: Point, end: Point): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.sqrt(dx * dx + dy * dy);

  if (length === 0) {
    return { x: 1, y: 0 };
  }

  return {
    x: dx / length,
    y: dy / length,
  };
}

export function snapToShapeBinding(
  point: Point,
  element: DriplElement,
  threshold: number = 20
): Point {
  const bounds = getElementBounds(element);

  const anchorPoints: Point[] = [
    { x: bounds.x, y: bounds.y + bounds.height / 2 },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 },
    { x: bounds.x + bounds.width / 2, y: bounds.y },
    { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height },
  ];

  let closestPoint: Point = point;
  let closestDistance = threshold;

  for (const anchor of anchorPoints) {
    const distance = Math.sqrt(Math.pow(point.x - anchor.x, 2) + Math.pow(point.y - anchor.y, 2));

    if (distance < closestDistance) {
      closestDistance = distance;
      closestPoint = anchor;
    }
  }

  return closestPoint;
}

export interface ArrowBinding {
  elementId: string;
  focus: number;
}

export function calculateArrowBinding(
  arrowEnd: Point,
  targetElement: DriplElement
): ArrowBinding | null {
  const bounds = getElementBounds(targetElement);

  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;

  const dx = arrowEnd.x - centerX;
  const dy = arrowEnd.y - centerY;

  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);

  let focus: number;

  if (absDx > absDy) {
    if (dx > 0) {
      focus = bounds.height > 0 ? 0.5 + (dy / bounds.height) * 0.5 : 0.5;
    } else {
      focus = bounds.height > 0 ? 0.5 - (dy / bounds.height) * 0.5 : 0.5;
    }
  } else {
    if (dy > 0) {
      focus = bounds.width > 0 ? 0.5 + (dx / bounds.width) * 0.5 : 0.5;
    } else {
      focus = bounds.width > 0 ? 0.5 - (dx / bounds.width) * 0.5 : 0.5;
    }
  }

  return {
    elementId: targetElement.id,
    focus: Math.max(0, Math.min(1, focus)),
  };
}

export function recalculateBinding(binding: ArrowBinding, element: DriplElement): Point {
  const bounds = getElementBounds(element);

  if (binding.focus < 0.25) {
    return {
      x: bounds.x + binding.focus * 4 * bounds.width,
      y: bounds.y,
    };
  } else if (binding.focus < 0.5) {
    return {
      x: bounds.x + bounds.width,
      y: bounds.y + (binding.focus - 0.25) * 4 * bounds.height,
    };
  } else if (binding.focus < 0.75) {
    return {
      x: bounds.x + (binding.focus - 0.5) * 4 * bounds.width,
      y: bounds.y + bounds.height,
    };
  } else {
    return {
      x: bounds.x,
      y: bounds.y + (binding.focus - 0.75) * 4 * bounds.height,
    };
  }
}

const arrowRouting = {
  calculateArrowPath,
  getArrowheadPoints,
  getDirectionVector,
  snapToShapeBinding,
  calculateArrowBinding,
  recalculateBinding,
};

export default arrowRouting;
