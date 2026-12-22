import type { DriplElement, LinearElement, NormalizedBinding, Point } from '@dripl/common';
import { bindArrowToElement } from '@/utils/arrow-binding';
import { findNearestShape } from './find-shape';
import { getDistance, perpendicularDistance, simplifyRdp, snapAngle } from './simplify';
import type { RectangleToolState } from '@/utils/tools/rectangle';
import type { EllipseToolState } from '@/utils/tools/ellipse';
import type { DiamondToolState } from '@/utils/tools/diamond';
import type { ArrowToolState } from '@/utils/tools/arrow';
import type { LineToolState } from '@/utils/tools/line';
import type { FreedrawToolState } from '@/utils/tools/freedraw';
import type { FrameToolState } from '@/utils/tools/frame';
import type { WebEmbedToolState } from '@/utils/tools/webEmbed';

export type ActiveToolState =
  | { type: 'rectangle'; state: RectangleToolState; id: string; seed: number }
  | { type: 'ellipse'; state: EllipseToolState; id: string; seed: number }
  | { type: 'diamond'; state: DiamondToolState; id: string; seed: number }
  | { type: 'arrow'; state: ArrowToolState; id: string; seed: number }
  | { type: 'line'; state: LineToolState; id: string; seed: number }
  | { type: 'freedraw'; state: FreedrawToolState; id: string; seed: number }
  | { type: 'frame'; state: FrameToolState; id: string; seed: number }
  | {
      type: 'embed';
      state: WebEmbedToolState;
      id: string;
      seed: number;
      url: string;
      title?: string;
    };

export type ToolTypeName =
  | 'select'
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'arrow'
  | 'line'
  | 'freedraw'
  | 'text'
  | 'image'
  | 'frame'
  | 'embed'
  | 'eraser';

export interface ToolStartOptions {
  shiftKey: boolean;
  altKey?: boolean;
  pressure?: number;
  pointerType?: string;
}

export interface ToolUpdateOptions {
  shiftKey: boolean;
  altKey?: boolean;
  pressure?: number;
  pointerType?: string;
  simulatePressure?: boolean;
  fixedPoints?: Point[];
}

export interface ToolStart {
  toolState: ActiveToolState | null;
  bindMode: 'orbit' | 'inside' | null;
}

export function createToolState(
  tool: ToolTypeName,
  point: Point,
  options: ToolStartOptions,
  id: string,
  seed: number
): ToolStart {
  const bindMode = tool === 'arrow' ? (options.altKey ? 'inside' : 'orbit') : null;
  let toolState: ActiveToolState | null = null;

  switch (tool) {
    case 'rectangle':
      toolState = {
        type: 'rectangle',
        id,
        seed,
        state: {
          startPoint: point,
          currentPoint: point,
          shiftKey: options.shiftKey,
          altKey: options.altKey,
        },
      };
      break;
    case 'ellipse':
      toolState = {
        type: 'ellipse',
        id,
        seed,
        state: {
          startPoint: point,
          currentPoint: point,
          shiftKey: options.shiftKey,
          altKey: options.altKey,
        },
      };
      break;
    case 'diamond':
      toolState = {
        type: 'diamond',
        id,
        seed,
        state: { startPoint: point, currentPoint: point, shiftKey: options.shiftKey },
      };
      break;
    case 'arrow':
      toolState = {
        type: 'arrow',
        id,
        seed,
        state: {
          points: [point, point],
          isComplete: false,
          isDragging: true,
          currentPoint: point,
        },
      };
      break;
    case 'line':
      toolState = {
        type: 'line',
        id,
        seed,
        state: {
          points: [point, point],
          isComplete: false,
          shiftKey: options.shiftKey,
          isDragging: true,
          currentPoint: point,
        },
      };
      break;
    case 'freedraw':
      toolState = {
        type: 'freedraw',
        id,
        seed,
        state: { points: [point], pressureValues: [options.pressure ?? 0.5], isComplete: false },
      };
      break;
    case 'frame':
      toolState = {
        type: 'frame',
        id,
        seed,
        state: { startPoint: point, currentPoint: point, shiftKey: options.shiftKey },
      };
      break;
    case 'embed':
      toolState = {
        type: 'embed',
        id,
        seed,
        state: { startPoint: point, currentPoint: point, shiftKey: options.shiftKey },
        url: '',
        title: undefined,
      };
      break;
    default:
      toolState = null;
  }

  return { toolState, bindMode };
}

export function advanceToolState(
  toolState: ActiveToolState,
  point: Point,
  options: ToolUpdateOptions
): ActiveToolState {
  switch (toolState.type) {
    case 'rectangle':
      return {
        ...toolState,
        state: {
          ...toolState.state,
          currentPoint: point,
          shiftKey: options.shiftKey,
          altKey: options.altKey,
        },
      };
    case 'ellipse':
      return {
        ...toolState,
        state: {
          ...toolState.state,
          currentPoint: point,
          shiftKey: options.shiftKey,
          altKey: options.altKey,
        },
      };
    case 'diamond':
    case 'frame':
    case 'embed':
      return {
        ...toolState,
        state: { ...toolState.state, currentPoint: point, shiftKey: options.shiftKey },
      };
    case 'arrow': {
      const fixed = options.fixedPoints ?? [toolState.state.points[0] ?? point];
      const start = fixed.at(-1) ?? point;
      const end = options.shiftKey ? snapAngle(start, point, 15) : point;
      return {
        ...toolState,
        state: {
          ...toolState.state,
          points:
            end.x === start.x && end.y === start.y && fixed.length > 1 ? fixed : [...fixed, end],
          currentPoint: end,
        },
      };
    }
    case 'line': {
      const fixed = options.fixedPoints ?? [toolState.state.points[0] ?? point];
      const start = fixed.at(-1) ?? point;
      const end = options.shiftKey ? snapAngle(start, point, 15) : point;
      return {
        ...toolState,
        state: {
          ...toolState.state,
          points:
            end.x === start.x && end.y === start.y && fixed.length > 1 ? fixed : [...fixed, end],
          currentPoint: end,
          shiftKey: options.shiftKey,
        },
      };
    }
    case 'freedraw': {
      const samples = toolState.state.points;
      const last = samples[samples.length - 1];
      if (last && getDistance(last, point) < MIN_FREEDRAW_SAMPLE_PX) return toolState;
      const pressure = options.simulatePressure
        ? last
          ? velocityPressure(last, point)
          : 0.5
        : (options.pressure ?? 0.5);
      return {
        ...toolState,
        state: {
          ...toolState.state,
          pressure,
          pressureValues: [...(toolState.state.pressureValues ?? []), pressure],
          points: [...toolState.state.points, point],
        },
      };
    }
  }
}

const TINY_SHAPE_PX = 5;

export function isTinyPreview(preview: DriplElement): boolean {
  const isTinyShape =
    (preview.type === 'rectangle' ||
      preview.type === 'ellipse' ||
      preview.type === 'diamond' ||
      preview.type === 'frame') &&
    (Math.abs(preview.width) < TINY_SHAPE_PX || Math.abs(preview.height) < TINY_SHAPE_PX);

  const points = 'points' in preview && Array.isArray(preview.points) ? preview.points : null;
  const isTinyLinear =
    (preview.type === 'line' || preview.type === 'arrow') &&
    points !== null &&
    points.length >= 2 &&
    getDistance(points[0] as Point, points[1] as Point) < TINY_SHAPE_PX;

  return isTinyShape || isTinyLinear;
}

export interface ArrowBindingMatch {
  element: DriplElement;
  binding: NormalizedBinding;
}

export interface DetectedArrowBindings {
  preview: DriplElement;
  startMatch: ArrowBindingMatch | null;
  endMatch: ArrowBindingMatch | null;
}

export function detectArrowBindings(
  preview: DriplElement,
  elements: DriplElement[],
  bindMode: 'orbit' | 'inside'
): DetectedArrowBindings {
  let startMatch: ArrowBindingMatch | null = null;
  let endMatch: ArrowBindingMatch | null = null;
  let next = preview;

  if (preview.type === 'arrow' && 'points' in preview) {
    const points = preview.points as Point[];
    const arrowId = preview.id;

    if (points.length >= 2) {
      const firstPoint = points[0]!;
      const lastPoint = points[points.length - 1]!;
      const startPoint = { x: preview.x + firstPoint.x, y: preview.y + firstPoint.y };
      const endPoint = { x: preview.x + lastPoint.x, y: preview.y + lastPoint.y };

      startMatch = findNearestShape(startPoint, elements, arrowId, bindMode);
      endMatch = findNearestShape(endPoint, elements, arrowId, bindMode);

      if (startMatch || endMatch) {
        next = {
          ...preview,
          startBinding: startMatch?.binding,
          endBinding: endMatch?.binding,
        };
      }
    }
  }

  return { preview: next, startMatch, endMatch };
}

export function bindCommittedArrow(
  committed: DriplElement,
  startMatch: ArrowBindingMatch | null,
  endMatch: ArrowBindingMatch | null,
  elements: DriplElement[]
): DriplElement[] {
  let next = elements;
  if (startMatch) {
    next = bindArrowToElement(
      committed as LinearElement,
      startMatch.element.id,
      'start',
      startMatch.binding.fixedPoint,
      startMatch.binding.mode,
      next
    );
  }
  if (endMatch) {
    next = bindArrowToElement(
      committed as LinearElement,
      endMatch.element.id,
      'end',
      endMatch.binding.fixedPoint,
      endMatch.binding.mode,
      next
    );
  }
  return next;
}

export function smoothFinishedPoints(points: Point[]): Point[] {
  return simplifyRdp(points, 0.8);
}

export const MIN_FREEDRAW_SAMPLE_PX = 1.25;

export function velocityPressure(from: Point, to: Point): number {
  const speed = getDistance(from, to) / 16;
  return Math.max(0.3, Math.min(1, 1 - speed * 0.3));
}

export function rdpKeptIndices(points: Point[], epsilon: number): number[] {
  const n = points.length;
  if (n === 0) return [];
  const keep = new Array<boolean>(n).fill(false);
  keep[0] = true;
  if (n > 1) keep[n - 1] = true;
  const stack: Array<[number, number]> = n > 2 ? [[0, n - 1]] : [];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    const first = points[start];
    const last = points[end];
    if (!first || !last || end - start < 2) continue;
    let maxDistance = -1;
    let maxIndex = start;
    for (let i = start + 1; i < end; i += 1) {
      const point = points[i];
      if (!point) continue;
      const distance = perpendicularDistance(point, first, last);
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }
    if (maxDistance > epsilon) {
      keep[maxIndex] = true;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) indices.push(i);
  }
  return indices;
}

export function smoothFinishedStroke(
  points: Point[],
  pressures: number[]
): { points: Point[]; pressures: number[] } {
  if (points.length <= 2 || pressures.length !== points.length) {
    return { points: simplifyRdp(points, 0.8), pressures };
  }
  const kept = rdpKeptIndices(points, 0.8);
  return {
    points: kept.map(i => points[i]!),
    pressures: kept.map(i => pressures[i]!),
  };
}
