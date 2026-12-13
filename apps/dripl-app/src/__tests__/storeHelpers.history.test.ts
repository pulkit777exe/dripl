import { describe, expect, it } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { generateKeyBetween } from 'fractional-indexing';

import {
  MAX_HISTORY,
  MAX_HISTORY_BYTES,
  buildElementsById,
  cloneElements,
  commitPresentFromHistory,
  ensureFractionalIndexes,
  generateFractionalIndexAfterAll,
  generateFractionalIndexBeforeAll,
  generateFractionalIndexBetween,
  pushPast,
  sortedInsert,
  withHistoryBeforeMutation,
} from '@/lib/store/helpers';
import { compareZOrder, sortElementsByZIndex } from '@/utils/zIndexUtils';

const rect = (id: string, extra: Partial<DriplElement> = {}): DriplElement =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    version: 1,
    versionNonce: 1,
    ...extra,
  }) as DriplElement;

function sitsBetween(key: string, before: string | null, after: string | null) {
  const probe = rect('probe', { fractionalIndex: key });
  const beforeEl = before === null ? null : rect('before', { fractionalIndex: before });
  const afterEl = after === null ? null : rect('after', { fractionalIndex: after });
  const afterBefore = beforeEl === null || compareZOrder(probe, beforeEl) > 0;
  const beforeAfter = afterEl === null || compareZOrder(probe, afterEl) < 0;
  return afterBefore && beforeAfter;
}

describe('generateFractionalIndexBetween', () => {
  it('resolves the neighbour ids to their fractional indexes and orders between them', () => {
    const elements = [
      rect('first', { fractionalIndex: 'a0' }),
      rect('second', { fractionalIndex: 'a1' }),
    ];

    const key = generateFractionalIndexBetween(elements, 'first', 'second');

    expect(sitsBetween(key, 'a0', 'a1')).toBe(true);
  });

  it('agrees with generateKeyBetween on the same pair of indexes', () => {
    const elements = [rect('a', { fractionalIndex: 'a0' }), rect('b', { fractionalIndex: 'a1' })];

    expect(generateFractionalIndexBetween(elements, 'a', 'b')).toBe(generateKeyBetween('a0', 'a1'));
  });

  it.each([
    ['no neighbours at all', null, null, null, null],
    ['only a lower neighbour', 'first', null, 'a0', null],
    ['only an upper neighbour', null, 'second', null, 'a1'],
  ] as const)(
    'orders against the open end of the scene with %s',
    (_label, beforeId, afterId, beforeKey, afterKey) => {
      const elements = [
        rect('first', { fractionalIndex: 'a0' }),
        rect('second', { fractionalIndex: 'a1' }),
      ];

      const key = generateFractionalIndexBetween(elements, beforeId, afterId);

      expect(typeof key).toBe('string');
      expect(sitsBetween(key, beforeKey, afterKey)).toBe(true);
    }
  );

  it('lands an element carrying the key between the two named elements', () => {
    const lo = generateKeyBetween(null, null);
    const mid = generateKeyBetween(lo, null);
    const hi = generateKeyBetween(mid, null);
    const elements = [rect('low', { fractionalIndex: lo }), rect('high', { fractionalIndex: hi })];

    const inserted = rect('inserted', {
      fractionalIndex: generateFractionalIndexBetween(elements, 'low', 'high'),
    });

    expect(sortedInsert(elements, inserted).map(e => e.id)).toEqual(['low', 'inserted', 'high']);
  });

  it('treats an unknown id as an open end rather than as a key', () => {
    const elements = [rect('present', { fractionalIndex: 'a0' })];

    const fromUnknown = generateFractionalIndexBetween(elements, 'ghost', null);
    const fromNothing = generateFractionalIndexBetween(elements, null, null);

    expect(fromUnknown).toBe(fromNothing);
    expect(sitsBetween(fromUnknown, 'a0', null)).toBe(true);
  });

  it('treats an unknown upper id as an open end too', () => {
    const elements = [rect('present', { fractionalIndex: 'a0' })];

    const fromUnknown = generateFractionalIndexBetween(elements, 'present', 'ghost');
    const fromNothing = generateFractionalIndexBetween(elements, 'present', null);

    expect(fromUnknown).toBe(fromNothing);
    expect(sitsBetween(fromUnknown, 'a0', null)).toBe(true);
  });

  it('lands after the known lower neighbour when the upper id is unknown', () => {
    const lo = generateKeyBetween(null, null);
    const elements = [rect('present', { fractionalIndex: lo })];

    const key = generateFractionalIndexBetween(elements, 'present', 'ghost');

    expect(compareZOrder(rect('p', { fractionalIndex: key }), elements[0]!) > 0).toBe(true);
  });

  it('does not mutate the scene it reads', () => {
    const elements = [rect('a', { fractionalIndex: 'a0' }), rect('b', { fractionalIndex: 'a1' })];
    const before = elements.map(e => e.fractionalIndex);

    generateFractionalIndexBetween(elements, 'a', 'b');

    expect(elements.map(e => e.fractionalIndex)).toEqual(before);
    expect(elements.map(e => e.id)).toEqual(['a', 'b']);
  });

  it('throws when both neighbours resolve to the same element', () => {
    const elements = [rect('only', { fractionalIndex: 'a0' })];

    expect(() => generateFractionalIndexBetween(elements, 'only', 'only')).toThrow();
  });
});

describe('generateFractionalIndexAfterAll / BeforeAll', () => {
  it('lands the new element after every existing one', () => {
    const lo = generateKeyBetween(null, null);
    const mid = generateKeyBetween(lo, null);
    const hi = generateKeyBetween(mid, null);
    const elements = [
      rect('mid', { fractionalIndex: mid }),
      rect('hi', { fractionalIndex: hi }),
      rect('lo', { fractionalIndex: lo }),
    ];

    const key = generateFractionalIndexAfterAll(elements);

    expect(
      compareZOrder(rect('probe', { fractionalIndex: key }), rect('hi', { fractionalIndex: hi })) >
        0
    ).toBe(true);
  });

  it('lands the new element before every existing one', () => {
    const elements = [rect('b', { fractionalIndex: 'a1' }), rect('a', { fractionalIndex: 'a0' })];

    const key = generateFractionalIndexBeforeAll(elements);

    expect(compareZOrder(rect('probe', { fractionalIndex: key }), elements[1]!) < 0).toBe(true);
  });

  it('reads the extreme of the sorted scene, not of the input order', () => {
    const lo = generateKeyBetween(null, null);
    const hi = generateKeyBetween(lo, null);
    const unsorted = [rect('hi', { fractionalIndex: hi }), rect('lo', { fractionalIndex: lo })];

    const afterKey = generateFractionalIndexAfterAll(unsorted);
    const beforeKey = generateFractionalIndexBeforeAll(unsorted);
    const highest = unsorted[0]!;
    const lowest = unsorted[1]!;

    expect(compareZOrder(rect('p', { fractionalIndex: afterKey }), highest) > 0).toBe(true);
    expect(compareZOrder(rect('p', { fractionalIndex: beforeKey }), lowest) < 0).toBe(true);
    expect(
      compareZOrder(
        rect('p', { fractionalIndex: beforeKey }),
        rect('p', { fractionalIndex: afterKey })
      ) < 0
    ).toBe(true);
  });

  it('handles elements with no fractional index as an open end', () => {
    const elements = [rect('a'), rect('b')];

    expect(typeof generateFractionalIndexAfterAll(elements)).toBe('string');
    expect(typeof generateFractionalIndexBeforeAll(elements)).toBe('string');
    expect(generateFractionalIndexAfterAll(elements)).toBe(
      generateFractionalIndexAfterAll(elements)
    );
  });

  it('handles an empty scene', () => {
    expect(typeof generateFractionalIndexAfterAll([])).toBe('string');
    expect(typeof generateFractionalIndexBeforeAll([])).toBe('string');
  });
});

describe('sortedInsert', () => {
  it('places a new element after the ones it sorts behind', () => {
    const elements = [
      rect('a', { fractionalIndex: 'a0' }),
      rect('b', { fractionalIndex: 'a1' }),
      rect('c', { fractionalIndex: 'a2' }),
    ];

    const next = sortedInsert(elements, rect('mid', { fractionalIndex: 'a1V' }));

    expect(next.map(e => e.id)).toEqual(['a', 'b', 'mid', 'c']);
  });

  it('places a new element before the ones it sorts ahead of', () => {
    const elements = [rect('b', { fractionalIndex: 'a1' }), rect('c', { fractionalIndex: 'a2' })];

    const next = sortedInsert(elements, rect('front', { fractionalIndex: 'a0V' }));

    expect(next.map(e => e.id)).toEqual(['front', 'b', 'c']);
  });

  it('keeps the result sorted for every insertion position', () => {
    const elements = ['a0', 'a1', 'a2', 'a3'].map((key, i) =>
      rect(`e${i}`, { fractionalIndex: key })
    );
    const sorted = sortElementsByZIndex(elements);

    for (let slot = 0; slot <= sorted.length; slot++) {
      const existing = sortElementsByZIndex(sorted.slice(0, slot));
      const beforeKey = existing[existing.length - 1]?.fractionalIndex ?? null;
      const afterKey = sorted[slot]?.fractionalIndex ?? null;
      const inserted = rect(`new-${slot}`, {
        fractionalIndex: generateKeyBetween(beforeKey ?? null, afterKey ?? null),
      });

      const next = sortedInsert(sorted, inserted);

      expect(next).toHaveLength(sorted.length + 1);
      expect(next.filter(e => e.id === inserted.id)).toHaveLength(1);
      const resorted = sortElementsByZIndex(next);
      expect(resorted.map(e => e.id)).toEqual(next.map(e => e.id));
    }
  });

  it('does not mutate the array it was given', () => {
    const elements = [rect('a', { fractionalIndex: 'a0' }), rect('b', { fractionalIndex: 'a1' })];
    const snapshot = elements.map(e => e.id);

    const next = sortedInsert(elements, rect('c', { fractionalIndex: 'a0V' }));

    expect(elements.map(e => e.id)).toEqual(snapshot);
    expect(next).not.toBe(elements);
  });

  it('appends when the scene is empty', () => {
    expect(sortedInsert([], rect('only')).map(e => e.id)).toEqual(['only']);
  });
});

describe('pushPast — count budget', () => {
  it('keeps the newest MAX_HISTORY snapshots when the count is exceeded', () => {
    const past = Array.from({ length: MAX_HISTORY }, (_, i) => [rect(`old-${i}`)]);
    const snapshot = [rect('newest')];

    const next = pushPast(past, snapshot);

    expect(next).toHaveLength(MAX_HISTORY);
    expect(next[next.length - 1]!.map(e => e.id)).toEqual(['newest']);
    expect(next[0]!.map(e => e.id)).toEqual(['old-1']);
    expect(next.flat().some(e => e.id === 'old-0')).toBe(false);
  });

  it('does not trim at exactly the limit', () => {
    const past = Array.from({ length: MAX_HISTORY - 1 }, (_, i) => [rect(`s-${i}`)]);

    const next = pushPast(past, [rect('newest')]);

    expect(next).toHaveLength(MAX_HISTORY);
    expect(next[0]!.map(e => e.id)).toEqual(['s-0']);
  });

  it('clones the snapshot it stores', () => {
    const element = rect('mutable');
    const snapshot = [element];

    const next = pushPast([], snapshot);
    element.x = 999;

    expect(next[0]![0]!.x).toBe(0);
  });

  it('does not mutate the past array it was given', () => {
    const past = [[rect('a')]];

    const next = pushPast(past, [rect('b')]);

    expect(past).toHaveLength(1);
    expect(next).toHaveLength(2);
  });
});

describe('pushPast — byte budget', () => {
  const oversized = () => {
    const perElement = MAX_HISTORY_BYTES / 250;
    return Array.from({ length: Math.ceil(perElement) + 1 }, (_, i) => rect(`big-${i}`));
  };

  it('evicts every snapshot older than the one that crossed the budget', () => {
    const big = oversized();
    const past: DriplElement[][] = [[rect('ancient')], [rect('older')], big];

    const next = pushPast(past, [rect('newest')]);

    expect(next.flat().some(e => e.id === 'ancient')).toBe(false);
    expect(next.flat().some(e => e.id === 'older')).toBe(false);
    expect(next.flat().some(e => e.id === 'big-0')).toBe(true);
    expect(next.flat().some(e => e.id === 'newest')).toBe(true);
  });

  it('does not treat an empty snapshot as the cut point', () => {
    const past: DriplElement[][] = [[rect('ancient')], []];

    const next = pushPast(past, [rect('newest')]);

    expect(next.flat().some(e => e.id === 'ancient')).toBe(true);
    expect(next).toHaveLength(3);
  });

  it('leaves an under-budget history untouched', () => {
    const past: DriplElement[][] = [[rect('a')], [rect('b')]];

    const next = pushPast(past, [rect('c')]);

    expect(next.map(s => s.map(e => e.id))).toEqual([['a'], ['b'], ['c']]);
  });

  it('charges stroke payload toward the budget, not just the element count', () => {
    const pointCount = Math.ceil((MAX_HISTORY_BYTES - 250) / 32) + 1;
    const stroke = {
      ...rect('stroke'),
      type: 'freedraw',
      points: Array.from({ length: pointCount }, (_, i) => ({ x: i, y: 0 })),
      pressureValues: Array.from({ length: pointCount }, () => 0.5),
    } as unknown as DriplElement;
    const past: DriplElement[][] = [[rect('ancient')], [stroke]];

    const next = pushPast(past, [rect('newest')]);

    expect(next.flat().some(e => e.id === 'ancient')).toBe(false);
    expect(next.flat().some(e => e.id === 'stroke')).toBe(true);
    expect(next.flat().some(e => e.id === 'newest')).toBe(true);
  });

  it('applies the count limit before the byte budget', () => {
    const past = Array.from({ length: MAX_HISTORY }, (_, i) => [rect(`s-${i}`)]);

    const next = pushPast(past, [rect('newest')]);

    expect(next).toHaveLength(MAX_HISTORY);
  });
});

describe('cloneElements', () => {
  it('produces a deep copy that shares nothing with the input', () => {
    const original = [rect('a')];
    const copy = cloneElements(original);

    expect(copy).toEqual(original);
    expect(copy).not.toBe(original);
    expect(copy[0]).not.toBe(original[0]);
  });
});

describe('buildElementsById', () => {
  it('maps every element by its id', () => {
    const elements = [rect('a'), rect('b')];

    const map = buildElementsById(elements);

    expect([...map.keys()]).toEqual(['a', 'b']);
    expect(map.get('a')).toBe(elements[0]);
  });

  it('keeps one entry per distinct id', () => {
    const elements = [rect('dup', { x: 1 }), rect('dup', { x: 2 })];

    const map = buildElementsById(elements);

    expect(map.size).toBe(1);
    expect(map.get('dup')?.x).toBe(2);
  });

  it('is empty for an empty scene', () => {
    expect(buildElementsById([]).size).toBe(0);
  });
});

describe('ensureFractionalIndexes', () => {
  it('leaves an already-indexed scene untouched, by identity', () => {
    const elements = [rect('a', { fractionalIndex: 'a0' }), rect('b', { fractionalIndex: 'a1' })];

    expect(ensureFractionalIndexes(elements)).toBe(elements);
  });

  it('fills in a missing index and preserves z-order', () => {
    const elements = [rect('b', { fractionalIndex: 'a1' }), rect('a')];

    const out = ensureFractionalIndexes(elements);

    expect(out.every(e => typeof e.fractionalIndex === 'string')).toBe(true);
    expect(sortElementsByZIndex(out).map(e => e.id)).toEqual(['a', 'b']);
  });

  it('keeps existing indexes and only fills the gaps', () => {
    const elements = [rect('a', { fractionalIndex: 'a0' }), rect('b')];

    const out = ensureFractionalIndexes(elements);

    expect(out.find(e => e.id === 'a')?.fractionalIndex).toBe('a0');
    expect(out.find(e => e.id === 'b')?.fractionalIndex).toBeTruthy();
  });
});

describe('withHistoryBeforeMutation', () => {
  it('pushes the present and clears the future', () => {
    const current = [rect('current')];

    const history = withHistoryBeforeMutation(
      { past: [[rect('past')]], future: [[rect('future')]] },
      current
    );

    expect(history.future).toEqual([]);
    expect(history.past).toHaveLength(2);
    expect(history.past[1]!.map(e => e.id)).toEqual(['current']);
  });

  it('does not alias the future array it replaced', () => {
    const future: DriplElement[][] = [[rect('future')]];

    const history = withHistoryBeforeMutation({ past: [], future }, []);

    expect(history.future).not.toBe(future);
  });
});

describe('commitPresentFromHistory', () => {
  it('copies both stacks rather than aliasing them', () => {
    const past: DriplElement[][] = [[rect('a')]];
    const future: DriplElement[][] = [[rect('b')]];

    const out = commitPresentFromHistory(past, future);

    expect(out.past).toEqual(past);
    expect(out.future).toEqual(future);
    expect(out.past).not.toBe(past);
    expect(out.future).not.toBe(future);
  });

  it('preserves the entries rather than deep-copying the snapshots', () => {
    const snapshot = [rect('a')];
    const past: DriplElement[][] = [snapshot];

    const out = commitPresentFromHistory(past, []);

    expect(out.past[0]).toBe(snapshot);
  });
});

describe('pushPast — no-op skip', () => {
  it('skips a snapshot identical to the latest entry', () => {
    const past = [[rect('a'), rect('b')]];
    const snapshot = [rect('a'), rect('b')];

    const next = pushPast(past, snapshot);

    expect(next).toHaveLength(1);
    expect(next[0]).toBe(past[0]);
  });

  it('skips when element references are shared with the latest entry', () => {
    const shared = [rect('a')];
    const past = [shared];

    expect(pushPast(past, shared)).toHaveLength(1);
  });

  it('pushes when a version marker moved, even with the same ids', () => {
    const past = [[rect('a', { version: 1, versionNonce: 1 })]];
    const snapshot = [rect('a', { version: 2, versionNonce: 9 })];

    const next = pushPast(past, snapshot);

    expect(next).toHaveLength(2);
  });

  it('pushes when membership changed', () => {
    const past = [[rect('a')]];

    expect(pushPast(past, [rect('a'), rect('b')])).toHaveLength(2);
    expect(pushPast(past, [])).toHaveLength(2);
    expect(pushPast([], [])).toHaveLength(1);
  });

  it('compares marker-less elements by value, not by id', () => {
    const bare = (id: string, x: number): DriplElement =>
      ({ id, type: 'rectangle', x, y: 0, width: 10, height: 10 }) as DriplElement;
    const past = [[bare('a', 0)]];

    expect(pushPast(past, [bare('a', 0)])).toHaveLength(1);
    expect(pushPast(past, [bare('a', 5)])).toHaveLength(2);
  });
});
