import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { DriplElement, LinearElement } from '@dripl/common';

import { mutateElement, type ElementUpdate } from '../mutateElement';
import {
  hasCachedBitmapForTest,
  renderStaticScene,
  resetElementBitmapCacheForTest,
  seedCacheEntryForTest,
  type StaticSceneFrameStats,
} from '../staticScene';
import { getShapeFromCache, setShapeInCache } from '../shape-cache';

function arrow(overrides: Partial<LinearElement> = {}): LinearElement {
  return {
    id: 'arrow-1',
    type: 'arrow',
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 50 },
    ],
    version: 3,
    versionNonce: 17,
    ...overrides,
  } as LinearElement;
}

function freedraw(overrides: Partial<DriplElement> = {}): DriplElement {
  return {
    id: 'freedraw-1',
    type: 'freedraw',
    x: 0,
    y: 0,
    width: 100,
    height: 50,
    points: [
      { x: 0, y: 0 },
      { x: 50, y: 25 },
      { x: 100, y: 50 },
    ],
    version: 1,
    versionNonce: 5,
    ...overrides,
  } as DriplElement;
}

function sceneCanvas(): HTMLCanvasElement {
  const ctx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    save: () => undefined,
    restore: () => undefined,
    setTransform: () => undefined,
    clearRect: () => undefined,
    scale: () => undefined,
    translate: () => undefined,
    rotate: () => undefined,
    drawImage: () => undefined,
    fillRect: () => undefined,
    strokeRect: () => undefined,
    setLineDash: () => undefined,
    fillText: () => undefined,
    strokeText: () => undefined,
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
    fill: () => undefined,
    measureText: () => ({ width: 0 }),
  };
  return {
    getContext: () => ctx,
    width: 800,
    height: 600,
    style: {},
  } as unknown as HTMLCanvasElement;
}

const MAX_NONCE = 2_147_483_647;

afterEach(() => {
  vi.restoreAllMocks();
  resetElementBitmapCacheForTest();
});

describe('mutateElement version contract', () => {
  it('increments version by exactly one for every mutated field', () => {
    const updates: ElementUpdate[] = [
      { x: 7 },
      { y: 7 },
      { width: 7 },
      { height: 7 },
      { angle: 0.5 },
      { opacity: 0.5 },
      { strokeColor: '#fff' },
      { backgroundColor: '#000' },
      { strokeWidth: 9 },
      { roughness: 2 },
      { strokeStyle: 'dashed' },
      { fillStyle: 'solid' },
      { groupId: 'g1' },
      { fractionalIndex: 'a1' },
      { text: 'hi' },
      { fontSize: 11 },
      { fontFamily: 'Inter' },
      { points: [{ x: 1, y: 1 }] },
      { src: 'https://example.test/a.png' },
    ];

    for (const update of updates) {
      const updated = mutateElement(arrow(), update);
      expect(updated.version).toBe(4);
    }
  });

  it('increments version by exactly one for any starting version', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2_000_000_000 }), version => {
        const updated = mutateElement(arrow({ version }), { x: 1 });
        expect(updated.version).toBe(version + 1);
      })
    );
  });

  it('treats a missing version as 0 and lands on 1', () => {
    const legacy = { ...arrow(), version: undefined } as unknown as DriplElement;
    expect(mutateElement(legacy, { x: 5 }).version).toBe(1);
  });

  it('redraws the versionNonce on every real mutation', () => {
    const nonces = new Set<number>();
    let current = arrow();
    for (let i = 0; i < 50; i += 1) {
      current = mutateElement(current, { x: i });
      nonces.add(current.versionNonce as number);
    }
    expect(nonces.size).toBeGreaterThan(40);
  });

  it('keeps versionNonce a non-negative integer inside the 31-bit range', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), index => {
        const updated = mutateElement(arrow(), { x: index });
        expect(Number.isInteger(updated.versionNonce)).toBe(true);
        expect(updated.versionNonce).toBeGreaterThanOrEqual(0);
        expect(updated.versionNonce).toBeLessThan(MAX_NONCE);
      })
    );
  });

  it('honours a zero versionNonce as a real value rather than "missing"', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const updated = mutateElement(arrow(), { x: 3 });
    expect(updated.versionNonce).toBe(0);
    expect('versionNonce' in updated).toBe(true);
  });

  it('advances the version by one per effective edit and not at all per no-op', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -3, max: 3 }), { minLength: 1, maxLength: 40 }),
        xs => {
          let current = arrow();
          for (const x of xs) {
            const isNoOp = x === current.x;
            const next = mutateElement(current, { x });
            expect(next.version).toBe((current.version ?? 0) + (isNoOp ? 0 : 1));
            current = next;
          }
        }
      )
    );
  });
});

describe('mutateElement no-op guard', () => {
  it('returns the same reference when no field differs', () => {
    const original = arrow();
    expect(mutateElement(original, { x: 0, y: 0, width: 100, height: 50 })).toBe(original);
  });

  it('treats an empty update as a no-op', () => {
    const original = arrow();
    expect(mutateElement(original, {})).toBe(original);
  });

  it('ignores undefined values rather than clearing the field', () => {
    const original = arrow();
    const noFields = { x: undefined, strokeColor: undefined } as unknown as ElementUpdate;
    const updated = mutateElement(original, noFields);
    expect(updated).toBe(original);
    expect(updated.x).toBe(0);
    expect(updated.strokeColor).toBeUndefined();
  });

  it('clears a field only when explicitly requested', () => {
    const original = { ...arrow(), labelId: 'label' };
    const updated = mutateElement(original, { labelId: undefined }, { clearUndefined: true });
    expect(updated.labelId).toBeUndefined();
    expect(updated.version).toBeGreaterThan(original.version!);

    const moved = mutateElement(original, { labelId: undefined, x: 100 });
    expect(moved.labelId).toBe('label');
    expect(moved.x).toBe(100);
  });

  it('commits when only one of several fields changes', () => {
    const updated = mutateElement(arrow(), { x: 0, y: 0, width: 250 });
    expect(updated).not.toBe(arrow());
    expect(updated.width).toBe(250);
  });

  it('does not invalidate the caches for a no-op', () => {
    const element = arrow();
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    expect(mutateElement(element, { x: 0 })).toBe(element);

    expect(hasCachedBitmapForTest(element)).toBe(true);
    expect(getShapeFromCache(element, 'light')).toEqual({ shape: 'drawable' });
  });

  it('compares point arrays by value, not by identity', () => {
    const original = arrow();
    const equalCopy = mutateElement(original, {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 50 },
      ],
    });
    expect(equalCopy).toBe(original);

    const movedY = mutateElement(original, {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 51 },
      ],
    });
    expect(movedY).not.toBe(original);

    const shorter = mutateElement(original, { points: [{ x: 0, y: 0 }] });
    expect(shorter).not.toBe(original);
  });
});

describe('mutateElement cache invalidation', () => {
  it('drops both the bitmap and the drawable on a size change', () => {
    const element = arrow();
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    const resized = mutateElement(element, { width: 42 });

    expect(hasCachedBitmapForTest(element)).toBe(false);
    expect(hasCachedBitmapForTest(resized)).toBe(false);
    expect(getShapeFromCache(resized, 'light')).toBeUndefined();
  });

  it('drops both caches for an appearance-only change too', () => {
    for (const appearance of [{ strokeColor: '#ff0000' }, { strokeWidth: 7 }]) {
      const element = arrow();
      seedCacheEntryForTest(element);
      setShapeInCache(element, { shape: 'drawable' } as never, 'light');

      const restyled = mutateElement(element, appearance);

      expect(hasCachedBitmapForTest(element)).toBe(false);
      expect(hasCachedBitmapForTest(restyled)).toBe(false);
      expect(getShapeFromCache(restyled, 'light')).toBeUndefined();
    }
  });

  it('carries both caches for an opacity change', () => {
    const element = arrow({ opacity: 1 });
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    const faded = mutateElement(element, { opacity: 0.5 });

    expect(hasCachedBitmapForTest(faded)).toBe(true);
    expect(getShapeFromCache(faded, 'light')).toEqual({ shape: 'drawable' });
  });

  it('invalidates the bitmap keyed by id even when the id map holds another object', () => {
    const original = arrow({ id: 'shared' });
    seedCacheEntryForTest(original);
    expect(hasCachedBitmapForTest(original)).toBe(true);

    const replacement = mutateElement(original, { width: 1 });
    expect(replacement.id).toBe('shared');
    expect(hasCachedBitmapForTest(original)).toBe(false);
    expect(hasCachedBitmapForTest(replacement)).toBe(false);
  });
});

describe('mutateElement cache carry-forward', () => {
  it('moves both caches to the successor on a position-only change', () => {
    for (const position of [{ x: 42 }, { y: 7 }, { fractionalIndex: 'a3' }]) {
      const element = arrow();
      seedCacheEntryForTest(element);
      setShapeInCache(element, { shape: 'drawable' } as never, 'light');

      const moved = mutateElement(element, position);

      expect(moved).not.toBe(element);
      expect(hasCachedBitmapForTest(element)).toBe(false);
      expect(getShapeFromCache(element, 'light')).toBeUndefined();
      expect(hasCachedBitmapForTest(moved)).toBe(true);
      expect(getShapeFromCache(moved, 'light')).toEqual({ shape: 'drawable' });
    }
  });

  it('is a cache hit on the next frame, not merely still present', () => {
    const element = arrow({ x: 10, y: 10 });
    seedCacheEntryForTest(element);

    const moved = mutateElement(element, { x: 60 });
    const seen: { frame: StaticSceneFrameStats | null } = { frame: null };
    renderStaticScene(
      sceneCanvas(),
      [moved],
      { x: 0, y: 0, width: 800, height: 600, zoom: 1 },
      {
        gridEnabled: false,
        gridSize: 20,
        zoom: 1,
        theme: 'light',
        dpr: 1,
        elements: [moved],
        visibleElements: [moved],
        onFrameStats: frame => {
          seen.frame = frame;
        },
      }
    );

    expect(seen.frame?.bitmapsReused).toBe(1);
    expect(seen.frame?.bitmapsGenerated).toBe(0);
  });

  it('carries angle for types rotated when blitted', () => {
    const element = arrow();
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    const rotated = mutateElement(element, { angle: Math.PI / 4 });

    expect(hasCachedBitmapForTest(rotated)).toBe(true);
    expect(getShapeFromCache(rotated, 'light')).toEqual({ shape: 'drawable' });
  });

  it('carries both caches for a freedraw rotation', () => {
    const element = freedraw();
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    const rotated = mutateElement(element, { angle: Math.PI / 4 });

    expect(hasCachedBitmapForTest(rotated)).toBe(true);
    expect(getShapeFromCache(rotated, 'light')).toEqual({ shape: 'drawable' });
  });

  it('drops both caches when a move arrives with a content change', () => {
    const element = arrow();
    seedCacheEntryForTest(element);
    setShapeInCache(element, { shape: 'drawable' } as never, 'light');

    const resized = mutateElement(element, { x: 42, width: 250 });

    expect(hasCachedBitmapForTest(resized)).toBe(false);
    expect(getShapeFromCache(resized, 'light')).toBeUndefined();
  });

  it('refuses to carry a bitmap that embeds another element', () => {
    const element = arrow({ labelId: 'label-1' } as Partial<LinearElement>);
    seedCacheEntryForTest(element, 120, 90, new Map([['label-1', 3]]));

    const moved = mutateElement(element, { x: 42 });

    expect(hasCachedBitmapForTest(element)).toBe(false);
    expect(hasCachedBitmapForTest(moved)).toBe(false);
  });
});
