import type { DriplElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';

export interface SnapGuide {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export function snapSelection(
  selection: { minX: number; minY: number; maxX: number; maxY: number },
  elements: readonly DriplElement[],
  dx: number,
  dy: number,
  tolerance: number,
  lockX = false,
  lockY = false,
  equalSpacing = true
) {
  const source = {
    x: selection.minX + dx,
    y: selection.minY + dy,
    width: selection.maxX - selection.minX,
    height: selection.maxY - selection.minY,
  };
  const targets = elements.map(getElementBounds);
  const guides: SnapGuide[] = [];
  function snap(axis: 'x' | 'y', locked: boolean) {
    if (locked) return 0;
    const size = axis === 'x' ? 'width' : 'height';
    const orthogonal = axis === 'x' ? 'y' : 'x';
    const orthogonalSize = axis === 'x' ? 'height' : 'width';
    const anchors = [source[axis], source[axis] + source[size] / 2, source[axis] + source[size]];
    let best: { offset: number; at: number; from: number; to: number } | undefined;
    for (const target of targets) {
      for (const at of [
        target[axis],
        target[axis] + target[size] / 2,
        target[axis] + target[size],
      ]) {
        for (const anchor of anchors) {
          const offset = at - anchor;
          if (Math.abs(offset) > tolerance) continue;
          if (
            best &&
            (Math.abs(offset) > Math.abs(best.offset) ||
              (Math.abs(offset) === Math.abs(best.offset) && at >= best.at))
          )
            continue;
          best = {
            offset,
            at,
            from: Math.min(source[orthogonal], target[orthogonal]),
            to: Math.max(
              source[orthogonal] + source[orthogonalSize],
              target[orthogonal] + target[orthogonalSize]
            ),
          };
        }
      }
    }
    if (equalSpacing) {
      const lane = targets.filter(
        target =>
          target[orthogonal] < source[orthogonal] + source[orthogonalSize] &&
          target[orthogonal] + target[orthogonalSize] > source[orthogonal]
      );
      const before = lane
        .filter(target => target[axis] + target[size] <= source[axis] + tolerance)
        .sort((a, b) => b[axis] + b[size] - (a[axis] + a[size]))[0];
      const after = lane
        .filter(target => target[axis] >= source[axis] + source[size] - tolerance)
        .sort((a, b) => a[axis] - b[axis])[0];
      const beforeBefore =
        before &&
        lane
          .filter(target => target[axis] + target[size] <= before[axis])
          .sort((a, b) => b[axis] + b[size] - a[axis] - a[size])[0];
      const afterAfter =
        after &&
        lane
          .filter(target => target[axis] >= after[axis] + after[size])
          .sort((a, b) => a[axis] - b[axis])[0];
      const candidates: { at: number; gaps: [number, number][] }[] = [];
      if (before && after && after[axis] >= before[axis] + before[size] + source[size]) {
        const at = (before[axis] + before[size] + after[axis] - source[size]) / 2;
        candidates.push({
          at,
          gaps: [
            [before[axis] + before[size], at],
            [at + source[size], after[axis]],
          ],
        });
      }
      if (before && beforeBefore) {
        const gap = before[axis] - (beforeBefore[axis] + beforeBefore[size]);
        const at = before[axis] + before[size] + gap;
        candidates.push({
          at,
          gaps: [
            [beforeBefore[axis] + beforeBefore[size], before[axis]],
            [before[axis] + before[size], at],
          ],
        });
      }
      if (after && afterAfter) {
        const gap = afterAfter[axis] - (after[axis] + after[size]);
        const at = after[axis] - source[size] - gap;
        candidates.push({
          at,
          gaps: [
            [at + source[size], after[axis]],
            [after[axis] + after[size], afterAfter[axis]],
          ],
        });
      }
      const gapMatch = candidates
        .filter(
          candidate =>
            Math.abs(candidate.at - source[axis]) <= tolerance &&
            candidate.gaps.every(([from, to]) => to >= from) &&
            !lane.some(
              target =>
                target[axis] < candidate.at + source[size] &&
                target[axis] + target[size] > candidate.at
            )
        )
        .sort(
          (a, b) => Math.abs(a.at - source[axis]) - Math.abs(b.at - source[axis]) || a.at - b.at
        )[0];
      if (gapMatch && (!best || Math.abs(gapMatch.at - source[axis]) < Math.abs(best.offset))) {
        const line = source[orthogonal] + source[orthogonalSize] / 2;
        const gapAxis = axis === 'x' ? 'y' : 'x';
        guides.push(
          ...gapMatch.gaps.map(([from, to]) => ({ axis: gapAxis, at: line, from, to }) as SnapGuide)
        );
        return gapMatch.at - source[axis];
      }
    }
    if (!best) return 0;
    guides.push({ axis, at: best.at, from: best.from, to: best.to });
    return best.offset;
  }
  return { dx: dx + snap('x', lockX), dy: dy + snap('y', lockY), guides };
}
