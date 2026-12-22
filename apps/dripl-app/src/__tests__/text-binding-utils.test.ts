import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement, TextElement } from '@dripl/common';
import {
  createTextElement,
  updateArrowLabelPosition,
  updateBoundTextPosition,
} from '@/utils/textBindingUtils';
import { getDefaultFontFamily } from '@/utils/fontPreferences';
import { createRecordingContext, type RecordingContext } from './helpers/canvas-recorder';
import { linear, rectangle } from './helpers/elements';

const LINE_HEIGHT = 25;

let rec: RecordingContext;

beforeEach(() => {
  rec = createRecordingContext({
    textWidths: { 'alpha beta': 95, 'alpha beta gamma': 200 },
    defaultCharWidth: 10,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(rec.ctx);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function textElement(id: string, overrides: Partial<TextElement> = {}): TextElement {
  return {
    ...rectangle(id, { x: 0, y: 0, width: 200, height: 20 }),
    type: 'text',
    text: 'Label',
    originalText: overrides.text ?? 'Label',
    fontSize: 20,
    fontFamily: 'Caveat',
    textAlign: 'left',
    verticalAlign: 'top',
    strokeColor: '#000000',
    ...overrides,
  } as unknown as TextElement;
}

describe('updateBoundTextPosition', () => {
  const shape = rectangle('shape', {
    x: 100,
    y: 200,
    width: 200,
    height: 100,
    strokeWidth: 0,
  });

  it('centres the label on the shape and sizes it to the shape inner width', () => {
    const label = textElement('label', { text: 'Login' });
    const placed = updateBoundTextPosition(shape, label);

    expect(placed.x).toBe(105);
    expect(placed.y).toBe(200 + 50 - LINE_HEIGHT / 2);
    expect(placed.width).toBe(190);
    expect(placed.height).toBe(LINE_HEIGHT);
    expect(placed.text).toBe('Login');
  });

  it('wraps at the shape width and grows one line box per line', () => {
    const narrow = rectangle('narrow', { x: 0, y: 0, width: 100, height: 60, strokeWidth: 0 });

    const placed = updateBoundTextPosition(
      narrow,
      textElement('label', { text: 'alpha beta gamma delta' })
    );

    expect(placed.text).toBe('alpha\nbeta\ngamma\ndelta');
    expect(placed.width).toBe(90);
    expect(placed.height).toBe(4 * LINE_HEIGHT);
  });

  it('is idempotent: repositioning the same label twice changes nothing', () => {
    const label = textElement('label', { text: 'aaaa bbbb cccc dddd' });
    const narrow = rectangle('narrow', { x: 0, y: 0, width: 100, height: 60, strokeWidth: 0 });

    const once = updateBoundTextPosition(narrow, label);
    const twice = updateBoundTextPosition(narrow, once);
    const thrice = updateBoundTextPosition(narrow, twice);

    expect(once.text).toBe('aaaa bbbb\ncccc dddd');
    expect(twice).toEqual(once);
    expect(thrice).toEqual(once);
    expect(twice.text.split('\n')).toHaveLength(2);
  });

  it('gives every label bound to one shape its own text and position', () => {
    const left = textElement('left', { text: 'Left' });
    const right = textElement('right', { text: 'Right', fontSize: 40 });

    const placedLeft = updateBoundTextPosition(shape, left);
    const placedRight = updateBoundTextPosition(shape, right);

    expect(placedLeft.text).toBe('Left');
    expect(placedRight.text).toBe('Right');
    expect(placedRight.height).not.toBe(placedLeft.height);
    expect(placedLeft).not.toBe(placedRight);
  });

  it('returns a new element and leaves both arguments untouched', () => {
    const label = Object.freeze(textElement('label', { text: 'Login' })) as unknown as TextElement;
    const frozenShape = Object.freeze(shape) as unknown as DriplElement;

    const placed = updateBoundTextPosition(frozenShape, label);

    expect(placed).not.toBe(label);
    expect(label.x).toBe(0);
    expect(label.text).toBe('Login');
    expect(shape.x).toBe(100);
    expect(placed.id).toBe('label');
    expect(placed.type).toBe('text');
    expect(placed.fontSize).toBe(20);
    expect(placed.textAlign).toBe('left');
  });

  it('measures with the default font size when the label carries none', () => {
    const withoutSize = {
      ...textElement('label', { text: 'Login' }),
      fontSize: undefined,
    } as unknown as TextElement;

    const placed = updateBoundTextPosition(shape, withoutSize);

    expect(placed.height).toBe(LINE_HEIGHT);
    expect(placed.y).toBe(200 + 50 - LINE_HEIGHT / 2);
  });

  it('handles a zero-size container without producing NaN coordinates', () => {
    const dot = rectangle('dot', { x: 50, y: 50, width: 0, height: 0, strokeWidth: 0 });

    const placed = updateBoundTextPosition(dot, textElement('label', { text: 'one two' }));

    for (const value of [placed.x, placed.y, placed.width, placed.height]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(placed.text).toBe('one\ntwo');
    expect(placed.x).toBe(50);
    expect(placed.height).toBe(2 * LINE_HEIGHT);
  });

  it('keeps an empty label as one empty line rather than none', () => {
    const placed = updateBoundTextPosition(shape, textElement('label', { text: '' }));

    expect(placed.text).toBe('');
    expect(placed.height).toBe(LINE_HEIGHT);
  });

  it('serves every measurement from one canvas instead of allocating per call', () => {
    const createElement = vi.spyOn(document, 'createElement');

    updateBoundTextPosition(shape, textElement('label-a', { text: 'alpha beta gamma delta' }));
    updateBoundTextPosition(shape, textElement('label-b', { text: 'one two three four five' }));

    const canvases = createElement.mock.calls.filter(([tag]) => tag === 'canvas');
    createElement.mockRestore();

    expect(canvases.length).toBeLessThanOrEqual(1);
  });

  it('still places a label when the browser refuses a 2D context for measuring', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    const placed = updateBoundTextPosition(
      rectangle('shape', { x: 100, y: 200, width: 200, height: 100, strokeWidth: 0 }),
      textElement('label', { text: 'aaaa bbbb cccc dddd' })
    );

    expect(placed.text).toBe('aaaa bbbb cccc dddd');
    expect(placed.x).toBe(105);
    expect(placed.height).toBe(0);
    expect(placed.y).toBe(250);
  });
});

describe('createTextElement', () => {
  it('creates a label with the editor defaults, placed at the given point', () => {
    const created = createTextElement('Hello', { x: 12, y: 34 });

    expect(created.type).toBe('text');
    expect(created.text).toBe('Hello');
    expect(created.originalText).toBe('Hello');
    expect(created.x).toBe(12);
    expect(created.y).toBe(34);
    expect(created.fontSize).toBe(16);
    expect(created.fontFamily).toBe(getDefaultFontFamily());
    expect(created.textAlign).toBe('left');
    expect(created.verticalAlign).toBe('top');
    expect(created.strokeColor).toBe('#000000');
    expect(created.width).toBe(200);
    expect(created.height).toBe(20);
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('lets the caller override every default', () => {
    const created = createTextElement(
      'Hello',
      { x: 0, y: 0 },
      {
        fontSize: 32,
        fontFamily: 'Inter',
        textAlign: 'center',
        verticalAlign: 'middle',
        strokeColor: '#ff0000',
        width: 120,
        height: 40,
      }
    );

    expect(created.fontSize).toBe(32);
    expect(created.fontFamily).toBe('Inter');
    expect(created.textAlign).toBe('center');
    expect(created.verticalAlign).toBe('middle');
    expect(created.strokeColor).toBe('#ff0000');
    expect(created.width).toBe(120);
    expect(created.height).toBe(40);
  });

  it('gives two labels created from the same point and text different ids', () => {
    const first = createTextElement('Hello', { x: 10, y: 10 });
    const second = createTextElement('Hello', { x: 10, y: 10 });

    expect(first.id).not.toBe(second.id);
  });
});

describe('updateArrowLabelPosition', () => {
  const label = textElement('label', { width: 50, height: 20 });

  it('uses the middle point of an odd-length arrow, in world coordinates', () => {
    const arrow = linear(
      'arrow',
      'arrow',
      [
        { x: 0, y: 0 },
        { x: 40, y: 20 },
        { x: 80, y: 0 },
      ],
      { x: 100, y: 100 }
    );

    const placed = updateArrowLabelPosition(arrow as never, label);

    expect(placed.x).toBe(140 - 25);
    expect(placed.y).toBe(120 - 10);
  });

  it('uses the midpoint of the middle segment of an even-length arrow', () => {
    const arrow = linear(
      'arrow',
      'arrow',
      [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
        { x: 60, y: 40 },
        { x: 80, y: 0 },
      ],
      { x: 100, y: 100 }
    );

    const placed = updateArrowLabelPosition(arrow as never, label);

    expect(placed.x).toBe(140 - 25);
    expect(placed.y).toBe(140 - 10);
  });

  it('leaves the label alone when the arrow has fewer than two points', () => {
    for (const points of [[{ x: 30, y: 30 }], []]) {
      const arrow = {
        ...linear('arrow', 'arrow', [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
        ]),
        points,
      } as never;
      expect(updateArrowLabelPosition(arrow, label)).toBe(label);
    }

    const withoutPoints = {
      ...linear('arrow', 'arrow', [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ]),
    };
    delete (withoutPoints as { points?: unknown }).points;
    expect(updateArrowLabelPosition(withoutPoints as never, label)).toBe(label);
  });

  it('does not mutate the arrow or the label', () => {
    const points = [
      { x: 40, y: 0 },
      { x: 0, y: 20 },
    ];
    const arrow = Object.freeze({
      ...linear(
        'arrow',
        'arrow',
        [
          { x: 40, y: 0 },
          { x: 0, y: 20 },
        ],
        { x: 100, y: 100 }
      ),
      points,
    }) as never;

    const placed = updateArrowLabelPosition(arrow, label);

    expect(placed).not.toBe(label);
    expect(placed.x).toBe(120 - 25);
    expect(placed.y).toBe(110 - 10);
    expect(points).toEqual([
      { x: 40, y: 0 },
      { x: 0, y: 20 },
    ]);
    expect(label.x).toBe(0);
    expect(placed.id).toBe('label');
  });
});
