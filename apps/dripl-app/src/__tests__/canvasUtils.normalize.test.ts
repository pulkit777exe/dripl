import { describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';

import { normalizeElement } from '@/utils/canvasUtils';
import { FONT_PREFERENCES } from '@/utils/fontPreferences';

const TWO_PI = 2 * Math.PI;

const bare = (over: Partial<DriplElement> = {}): DriplElement =>
  ({
    id: 'e1',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    ...over,
  }) as DriplElement;

const isNormalized = (element: DriplElement) => {
  expect(typeof element.id).toBe('string');
  expect(element.id.length).toBeGreaterThan(0);
  expect(typeof element.type).toBe('string');
  expect(element.type.length).toBeGreaterThan(0);
  expect(element.width).toBeGreaterThanOrEqual(1);
  expect(element.height).toBeGreaterThanOrEqual(1);
  expect(element.angle).toBeGreaterThanOrEqual(0);
  expect(element.angle).toBeLessThan(TWO_PI);
};

describe('normalizeElement — required fields', () => {
  it('keeps every supplied field and leaves the result usable', () => {
    const input = bare({ x: 5, y: 6, width: 20, height: 30, strokeColor: '#ff0000' });

    const out = normalizeElement(input);

    isNormalized(out);
    expect(out.x).toBe(5);
    expect(out.y).toBe(6);
    expect(out.width).toBe(20);
    expect(out.height).toBe(30);
    expect(out.strokeColor).toBe('#ff0000');
  });

  it('mints an id when one is missing', () => {
    const input = { ...bare(), id: '' } as DriplElement;

    const out = normalizeElement(input);

    expect(out.id).not.toBe('');
    isNormalized(out);
  });

  it('gives distinct elements distinct minted ids', () => {
    const a = normalizeElement({ ...bare(), id: '' } as DriplElement);
    const b = normalizeElement({ ...bare(), id: '' } as DriplElement);

    expect(a.id).not.toBe(b.id);
  });

  it('falls back to the rectangle renderer for an unknown type', () => {
    const out = normalizeElement({ ...bare(), type: '' } as unknown as DriplElement);

    expect(out.type).toBe('rectangle');
  });

  it.each([
    ['x', 0],
    ['y', 0],
  ])('defaults a missing %s to the origin', (field, expected) => {
    const input = bare();
    delete (input as unknown as Record<string, unknown>)[field];

    const out = normalizeElement(input);

    expect(out[field as 'x' | 'y']).toBe(expected);
  });

  it('keeps an explicit zero coordinate rather than treating it as missing', () => {
    const out = normalizeElement(bare({ x: 0, y: 0 }));

    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
  });
});

describe('normalizeElement — size floor', () => {
  it.each([
    ['a zero width', { width: 0 }],
    ['a negative width', { width: -50 }],
    ['a zero height', { height: 0 }],
    ['a negative height', { height: -1 }],
  ])('floors %s at one pixel', (_label, over) => {
    const out = normalizeElement(bare(over as Partial<DriplElement>));

    expect(out.width).toBeGreaterThanOrEqual(1);
    expect(out.height).toBeGreaterThanOrEqual(1);
  });

  it('leaves a size above the floor untouched', () => {
    const out = normalizeElement(bare({ width: 250, height: 175 }));

    expect(out.width).toBe(250);
    expect(out.height).toBe(175);
  });

  it('defaults an absent size to 100 rather than to the floor', () => {
    const input = bare();
    delete (input as unknown as Record<string, unknown>).width;
    delete (input as unknown as Record<string, unknown>).height;

    const out = normalizeElement(input);

    expect(out.width).toBe(100);
    expect(out.height).toBe(100);
  });
});

describe('normalizeElement — angle', () => {
  it.each([
    ['a full turn plus a quarter', 2.5 * Math.PI, 0.5 * Math.PI],
    ['two full turns plus a quarter', 4.5 * Math.PI, 0.5 * Math.PI],
  ])('wraps %s back into one revolution', (_label, input, expected) => {
    const out = normalizeElement(bare({ angle: input }));

    expect(out.angle).toBeCloseTo(expected, 10);
  });

  it('corrects a negative angle into the positive range', () => {
    const out = normalizeElement(bare({ angle: -0.25 * TWO_PI }));

    expect(out.angle).toBeCloseTo(1.5 * Math.PI, 10);
  });

  it('maps the two signed representations of a quarter turn to the same angle', () => {
    const positive = normalizeElement(bare({ angle: 0.25 * TWO_PI })).angle;
    const negative = normalizeElement(bare({ angle: -0.75 * TWO_PI })).angle;

    expect(negative as number).toBeCloseTo(positive as number, 10);
  });

  it.each([
    ['zero', 0],
    ['a full turn', TWO_PI],
    ['just under a full turn', TWO_PI - 1e-9],
  ])('keeps %s inside the range', (_label, input) => {
    const out = normalizeElement(bare({ angle: input }));

    expect(out.angle).toBeGreaterThanOrEqual(0);
    expect(out.angle).toBeLessThanOrEqual(TWO_PI);
  });

  it.each([
    ['null', null],
    ['a string', '90'],
    ['an array', [1, 2]],
  ])('replaces a non-numeric angle (%s) with zero', (_label, angle) => {
    const out = normalizeElement({ ...bare(), angle } as unknown as DriplElement);

    expect(out.angle).toBe(0);
    isNormalized(out);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('zeroes a %s angle rather than letting it poison the coordinates', (_label, angle) => {
    const out = normalizeElement({ ...bare(), angle } as unknown as DriplElement);

    expect(out.angle).toBe(0);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.y)).toBe(true);
    expect(Number.isFinite(out.width)).toBe(true);
    expect(Number.isFinite(out.height)).toBe(true);
  });

  it('still wraps an ordinary out-of-range angle into 0..2π', () => {
    const tau = 2 * Math.PI;
    expect(normalizeElement({ ...bare(), angle: tau + 1 } as DriplElement).angle).toBeCloseTo(
      1,
      10
    );
    expect(normalizeElement({ ...bare(), angle: -1 } as DriplElement).angle).toBeCloseTo(
      tau - 1,
      10
    );
  });

  it('defaults an absent angle to zero', () => {
    const input = bare();
    delete (input as unknown as Record<string, unknown>).angle;

    expect(normalizeElement(input).angle).toBe(0);
  });

  it('cannot reach the non-number else branch, whatever the input angle is', () => {
    const nonNumeric = [
      null,
      undefined,
      '90',
      '',
      {},
      [],
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      true,
      () => 0,
    ];

    for (const angle of nonNumeric) {
      const out = normalizeElement({ ...bare(), angle } as unknown as DriplElement);
      expect(typeof out.angle).toBe('number');
    }
    expect(normalizeElement(bare({ angle: 2.5 * Math.PI })).angle).toBeCloseTo(0.5 * Math.PI, 10);
  });
});

describe('normalizeElement — style defaults', () => {
  it('fills every style field the renderer reads', () => {
    const input = bare();
    delete (input as unknown as Record<string, unknown>).strokeColor;
    delete (input as unknown as Record<string, unknown>).strokeWidth;
    delete (input as unknown as Record<string, unknown>).strokeStyle;
    delete (input as unknown as Record<string, unknown>).backgroundColor;
    delete (input as unknown as Record<string, unknown>).fillStyle;
    delete (input as unknown as Record<string, unknown>).roughness;
    delete (input as unknown as Record<string, unknown>).opacity;
    delete (input as unknown as Record<string, unknown>).isDeleted;
    delete (input as unknown as Record<string, unknown>).version;
    delete (input as unknown as Record<string, unknown>).versionNonce;

    const out = normalizeElement(input);

    expect(out.strokeColor).toBe('#000000');
    expect(out.strokeWidth).toBe(2);
    expect(out.strokeStyle).toBe('solid');
    expect(out.backgroundColor).toBe('transparent');
    expect(out.fillStyle).toBe('hachure');
    expect(out.roughness).toBe(1);
    expect(out.opacity).toBe(1);
    expect(out.isDeleted).toBe(false);
    expect(typeof out.version).toBe('number');
    expect(typeof out.versionNonce).toBe('number');
  });

  it('keeps a falsy numeric style value rather than replacing it with the default', () => {
    const out = normalizeElement(bare({ strokeWidth: 0, opacity: 0, roughness: 0 }));

    expect(out.strokeWidth).toBe(0);
    expect(out.opacity).toBe(0);
    expect(out.roughness).toBe(0);
  });

  it('folds a zero version to the initial version', () => {
    expect(normalizeElement(bare({ version: 0 })).version).toBe(1);
    expect(normalizeElement(bare({ version: 7 })).version).toBe(7);
  });

  it('mints a positive version nonce when one is missing', () => {
    const out = normalizeElement(bare());

    expect(typeof out.versionNonce).toBe('number');
    expect(out.versionNonce).toBeGreaterThanOrEqual(0);
  });

  it('stamps an updated time when none is supplied', () => {
    const before = Date.now();
    const out = normalizeElement(bare());

    expect(typeof out.updated).toBe('number');
    expect(out.updated).toBeGreaterThanOrEqual(before);
  });

  it('keeps an existing updated time', () => {
    expect(normalizeElement(bare({ updated: 1234 })).updated).toBe(1234);
  });

  it('preserves unknown fields from the input', () => {
    const input = { ...bare(), locked: true, customField: 'keep me' } as unknown as DriplElement;

    const out = normalizeElement(input) as unknown as Record<string, unknown>;

    expect(out.locked).toBe(true);
    expect(out.customField).toBe('keep me');
  });
});

describe('normalizeElement — points for linear elements', () => {
  it.each(['line', 'arrow', 'freedraw'] as const)('gives a %s an empty points array', type => {
    const input = { ...bare(), type } as DriplElement;
    delete (input as unknown as Record<string, unknown>).points;

    const out = normalizeElement(input);

    expect(Array.isArray(out.points)).toBe(true);
    expect(out.points).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a string', '0,0'],
    ['an object', { x: 0, y: 0 }],
    ['a number', 5],
  ])('replaces a non-array points value (%s) with an empty array', (_label, points) => {
    const out = normalizeElement({
      ...bare(),
      type: 'line',
      points,
    } as unknown as DriplElement);

    expect(out.points).toEqual([]);
  });

  it('leaves an existing points array untouched', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
    ];

    const out = normalizeElement({ ...bare(), type: 'arrow', points } as DriplElement);

    expect(out.points).toEqual(points);
  });

  it('does not touch points on a non-linear element', () => {
    const out = normalizeElement({
      ...bare(),
      type: 'rectangle',
      points: [{ x: 1, y: 2 }],
    } as unknown as DriplElement);

    expect(out.points).toEqual([{ x: 1, y: 2 }]);
  });
});

describe('normalizeElement — text defaults', () => {
  it('gives a text element with no content an empty string and both font defaults', () => {
    const input = { ...bare(), type: 'text' } as DriplElement;
    delete (input as unknown as Record<string, unknown>).text;
    delete (input as unknown as Record<string, unknown>).fontSize;
    delete (input as unknown as Record<string, unknown>).fontFamily;

    const out = normalizeElement(input);

    expect(out.text).toBe('');
    expect(out.fontSize).toBe(20);
    expect(out.fontFamily).toBe(FONT_PREFERENCES.handwritten);
  });

  it('keeps supplied text, size and family', () => {
    const out = normalizeElement({
      ...bare(),
      type: 'text',
      text: 'hello',
      fontSize: 32,
      fontFamily: FONT_PREFERENCES.mono,
    } as unknown as DriplElement);

    expect(out.text).toBe('hello');
    expect(out.fontSize).toBe(32);
    expect(out.fontFamily).toBe(FONT_PREFERENCES.mono);
  });

  it('applies the font defaults only on the same branch that supplies the empty text', () => {
    const withContent = normalizeElement({
      ...bare(),
      type: 'text',
      text: 'hi',
    } as unknown as DriplElement);
    const withoutContent = normalizeElement({ ...bare(), type: 'text' } as DriplElement);

    expect(withContent.text).toBe('hi');
    expect(withContent.fontFamily).toBeUndefined();
    expect(withoutContent.text).toBe('');
    expect(withoutContent.fontFamily).toBe(FONT_PREFERENCES.handwritten);
  });

  it('keeps an explicitly empty font string on a text element that has content', () => {
    const out = normalizeElement({
      ...bare(),
      type: 'text',
      text: 'hi',
      fontFamily: '',
    } as unknown as DriplElement);

    expect(out.fontFamily).toBe('');
  });

  it('does not apply text defaults to a non-text element', () => {
    const out = normalizeElement({ ...bare(), type: 'rectangle' } as DriplElement);

    expect((out as unknown as Record<string, unknown>).text).toBeUndefined();
    expect((out as unknown as Record<string, unknown>).fontSize).toBeUndefined();
  });
});

describe('normalizeElement — image defaults', () => {
  it('gives an image element with no source an empty src', () => {
    const input = { ...bare(), type: 'image' } as DriplElement;
    delete (input as unknown as Record<string, unknown>).src;

    expect(normalizeElement(input).src).toBe('');
  });

  it('keeps a supplied source', () => {
    const out = normalizeElement({
      ...bare(),
      type: 'image',
      src: 'https://example.test/a.png',
    } as unknown as DriplElement);

    expect(out.src).toBe('https://example.test/a.png');
  });

  it('does not apply the image default to another type', () => {
    const out = normalizeElement(bare({ type: 'frame' }) as DriplElement);

    expect((out as unknown as Record<string, unknown>).src).toBeUndefined();
  });
});

describe('normalizeElement — frame defaults', () => {
  it('gives a frame with no padding the default padding', () => {
    const input = { ...bare(), type: 'frame' } as DriplElement;
    delete (input as unknown as Record<string, unknown>).padding;

    expect(normalizeElement(input).padding).toBe(20);
  });

  it('keeps a numeric padding of zero', () => {
    expect(
      normalizeElement({ ...bare(), type: 'frame', padding: 0 } as unknown as DriplElement).padding
    ).toBe(0);
  });

  it.each([
    ['null', null],
    ['a string', '20'],
    ['an object', {}],
  ])('replaces a non-numeric padding (%s) with the default', (_label, padding) => {
    const out = normalizeElement({
      ...bare(),
      type: 'frame',
      padding,
    } as unknown as DriplElement);

    expect(out.padding).toBe(20);
  });

  it('keeps a supplied numeric padding', () => {
    expect(
      normalizeElement({ ...bare(), type: 'frame', padding: 48 } as unknown as DriplElement).padding
    ).toBe(48);
  });

  it('does not apply the frame default to another type', () => {
    const out = normalizeElement(bare({ padding: 0 }) as unknown as DriplElement);

    expect(out.padding).toBe(0);
  });
});

describe('normalizeElement — determinism', () => {
  it('is idempotent once every defaulted field is present', () => {
    const once = normalizeElement(bare());
    const twice = normalizeElement(once);

    expect(twice).toEqual(once);
  });

  it('only mints a fresh nonce when the input lacks one', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      expect(normalizeElement(bare({ versionNonce: 99 })).versionNonce).toBe(99);
      expect(normalizeElement(bare()).versionNonce).toBe(Math.floor(0.5 * 2_147_483_647));
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves an explicit zero nonce, which is a real value in the LWW fence', () => {
    const out = normalizeElement(bare({ versionNonce: 0 }));

    expect(out.versionNonce).toBe(0);
  });
});
