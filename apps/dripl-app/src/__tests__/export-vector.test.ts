import { describe, expect, it } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { escapeXml, exportToSvg, safeSvgPaint, safeSvgUrl } from '@/utils/export/vector';
import { linear, rectangle } from './helpers/elements';

const STYLE = { strokeColor: '#1e1e1e', strokeWidth: 0, opacity: 1 };

function readBlob(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

async function svgOf(elements: DriplElement[], options = {}): Promise<string> {
  return readBlob(exportToSvg(elements, options));
}

async function parseSvg(elements: DriplElement[], options = {}): Promise<Document> {
  const markup = await svgOf(elements, options);
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const error = doc.querySelector('parsererror');
  expect(error?.textContent ?? null).toBeNull();
  return doc;
}

describe('escapeXml', () => {
  it('escapes the five XML metacharacters, ampersand first', () => {
    expect(escapeXml('&lt;')).toBe('&amp;lt;');
    expect(escapeXml('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
    expect(escapeXml("it's")).toBe('it&apos;s');
    expect(escapeXml('plain')).toBe('plain');
  });
});

describe('safeSvgUrl', () => {
  it('allows same-origin paths and https URLs', () => {
    expect(safeSvgUrl('/assets/logo.png')).toBe('/assets/logo.png');
    expect(safeSvgUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(safeSvgUrl('HTTPS://EXAMPLE.COM/a.png')).toBe('HTTPS://EXAMPLE.COM/a.png');
    expect(safeSvgUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(
      'data:image/png;base64,iVBORw0KGgo='
    );
  });

  it('rejects a protocol-relative URL, which points at another origin', () => {
    expect(safeSvgUrl('//evil.example/x.png')).toBe('');
  });

  it('rejects a non-raster data URL', () => {
    expect(safeSvgUrl('data:image/svg+xml;base64,PHN2Zy8+')).toBe('');
    expect(safeSvgUrl('data:text/html;base64,PHNjcmlwdD4=')).toBe('');
    expect(safeSvgUrl('data:image/svg+xml,<svg onload="alert(1)"/>')).toBe('');
    expect(safeSvgUrl('data:text/html,<script>alert(1)</script>')).toBe('');
  });

  it('rejects an insecure http image URL, which drops the image from the export', () => {
    expect(safeSvgUrl('http://example.com/a.png')).toBe('');
  });

  it('rejects script and file URLs', () => {
    expect(safeSvgUrl('javascript:alert(1)')).toBe('');
    expect(safeSvgUrl('file:///etc/passwd')).toBe('');
    expect(safeSvgUrl('data:image/png,notbase64')).toBe('');
  });
});

describe('safeSvgPaint', () => {
  it('accepts the colour forms the editor can produce', () => {
    for (const value of [
      '#000',
      '#1e1e1e',
      '#1e1e1e80',
      'transparent',
      'none',
      'rgb(1, 2, 3)',
      'rgba(1, 2, 3, 0.5)',
      'hsl(120, 50%, 50%)',
    ]) {
      expect(safeSvgPaint(value, 'FALLBACK')).toBe(value);
    }
    expect(safeSvgPaint('  #1e1e1e  ', 'FALLBACK')).toBe('#1e1e1e');
  });

  it('rejects a paint-server URL and anything that is not a plain colour', () => {
    expect(safeSvgPaint('url(#gradient)', 'transparent')).toBe('transparent');
    expect(safeSvgPaint('url(javascript:alert(1))', 'transparent')).toBe('transparent');
    expect(safeSvgPaint('red" onload="alert(1)', 'transparent')).toBe('transparent');
    expect(safeSvgPaint('red; stroke:url(#x)', 'transparent')).toBe('transparent');
    expect(safeSvgPaint('', 'transparent')).toBe('transparent');
  });
});

describe('exportToSvg: document frame', () => {
  it('derives the viewBox from the scene bounds plus padding, keeping world coordinates', () => {
    return parseSvg([
      rectangle('a', { ...STYLE, x: 10, y: 20, width: 100, height: 60 }),
      rectangle('b', { ...STYLE, x: -30, y: 5, width: 40, height: 40 }),
    ]).then(doc => {
      const root = doc.documentElement;
      expect(root.getAttribute('viewBox')).toBe('-46 -11 172 107');
      expect(root.getAttribute('width')).toBe('172');
      expect(root.getAttribute('height')).toBe('107');
      expect(root.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg');
    });
  });

  it('caps custom dimensions at 8192', async () => {
    const markup = await svgOf([rectangle('a', { ...STYLE })], {
      customWidth: 20_000,
      customHeight: 20_000,
    });
    expect(markup).toContain('width="8192"');
    expect(markup).toContain('height="8192"');
  });
});

describe('exportToSvg: element geometry', () => {
  it('emits world coordinates for every shape, so the file round-trips', async () => {
    const doc = await parseSvg([
      rectangle('r', { ...STYLE, x: 10, y: 20, width: 100, height: 60 }),
      {
        ...rectangle('e', { ...STYLE, x: 200, y: 0, width: 90, height: 90 }),
        type: 'ellipse',
      } as unknown as DriplElement,
      linear(
        'l',
        'line',
        [
          { x: 0, y: 0 },
          { x: 60, y: 30 },
        ],
        { ...STYLE, x: 500, y: 500 }
      ) as DriplElement,
    ]);

    const rect = doc.querySelector('rect')!;
    expect([
      rect.getAttribute('x'),
      rect.getAttribute('y'),
      rect.getAttribute('width'),
      rect.getAttribute('height'),
    ]).toEqual(['10', '20', '100', '60']);

    const ellipse = doc.querySelector('ellipse')!;
    expect([
      ellipse.getAttribute('cx'),
      ellipse.getAttribute('cy'),
      ellipse.getAttribute('rx'),
      ellipse.getAttribute('ry'),
    ]).toEqual(['245', '45', '45', '45']);

    const path = doc.querySelector('path')!;
    expect(path.getAttribute('d')).toBe('M 500 500 L 560 530');
    expect(path.getAttribute('fill')).toBe('none');
  });

  it('emits a diamond as a four-point polygon in top/right/bottom/left order', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('d', { ...STYLE, x: 0, y: 0, width: 100, height: 60 }),
        type: 'diamond',
      } as unknown as DriplElement,
    ]);

    const polygon = doc.querySelector('polygon')!;
    expect(polygon.getAttribute('points')).toBe('50,0 100,30 50,60 0,30');
  });

  it('fills an arrow but leaves a line unfilled', async () => {
    const doc = await parseSvg([
      {
        ...linear(
          'a',
          'arrow',
          [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
          { ...STYLE, fillColor: '#ff0000' }
        ),
      } as unknown as DriplElement,
      {
        ...linear(
          'l',
          'line',
          [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
          ],
          { ...STYLE, fillColor: '#ff0000' }
        ),
      } as unknown as DriplElement,
    ]);

    const [arrow, line] = Array.from(doc.documentElement.children).filter(
      node => node.tagName === 'path'
    );
    expect(arrow!.getAttribute('fill')).toBe('#ff0000');
    expect(line!.getAttribute('fill')).toBe('none');
  });

  it('emits text with the anchor and baseline implied by its alignment', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('c', { ...STYLE, x: 0, y: 0, width: 100, height: 60 }),
        type: 'text',
        text: 'A\nB',
        originalText: 'A\nB',
      } as unknown as DriplElement,
      {
        ...rectangle('r', { ...STYLE, x: 200, y: 0, width: 100, height: 60 }),
        type: 'text',
        text: 'right',
        originalText: 'right',
        textAlign: 'right',
      } as unknown as DriplElement,
      {
        ...rectangle('d', { ...STYLE, x: 400, y: 0, width: 100, height: 60 }),
        type: 'text',
        text: 'centre',
        originalText: 'centre',
        textAlign: 'center',
        fontSize: 10,
      } as unknown as DriplElement,
    ]);

    const texts = Array.from(doc.querySelectorAll('text'));
    expect(texts[0]!.getAttribute('text-anchor')).toBe('start');
    expect(texts[0]!.getAttribute('font-size')).toBe('20');
    expect(texts[0]!.getAttribute('font-family')).toContain('cursive');
    const spans = Array.from(texts[0]!.querySelectorAll('tspan'));
    expect(spans.map(span => span.textContent)).toEqual(['A', 'B']);
    expect(spans.map(span => span.getAttribute('y'))).toEqual(['20', '45']);

    expect(texts[1]!.getAttribute('text-anchor')).toBe('end');
    expect(Array.from(texts[1]!.querySelectorAll('tspan'))[0]!.getAttribute('x')).toBe('300');
    expect(texts[2]!.getAttribute('text-anchor')).toBe('middle');
    expect(texts[2]!.getAttribute('font-size')).toBe('10');
    expect(Array.from(texts[2]!.querySelectorAll('tspan'))[0]!.getAttribute('x')).toBe('450');
  });

  it('escapes element text so the file stays parseable', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('t', { ...STYLE, x: 0, y: 0, width: 100, height: 60 }),
        type: 'text',
        text: 'a & b <c> "d" \'e\'',
        originalText: 'a & b <c> "d" \'e\'',
      } as unknown as DriplElement,
      {
        ...rectangle('blank', { ...STYLE, x: 200, y: 0, width: 100, height: 60 }),
        type: 'text',
        text: undefined,
      } as unknown as DriplElement,
    ]);

    const texts = Array.from(doc.querySelectorAll('text'));
    expect(texts[0]!.textContent).toBe('a & b <c> "d" \'e\'');
    expect(texts[1]!.textContent).toBe('');
    expect(texts[1]!.querySelectorAll('tspan')).toHaveLength(1);
  });

  it('links an image only when its URL passes the allow-list', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('safe', { ...STYLE, x: 0, y: 0, width: 40, height: 40 }),
        type: 'image',
        src: '/assets/a.png',
      } as unknown as DriplElement,
      {
        ...rectangle('unsafe', { ...STYLE, x: 100, y: 0, width: 40, height: 40 }),
        type: 'image',
        src: 'javascript:alert(1)',
      } as unknown as DriplElement,
      {
        ...rectangle('empty', { ...STYLE, x: 200, y: 0, width: 40, height: 40 }),
        type: 'image',
        src: '',
      } as unknown as DriplElement,
    ]);

    const images = Array.from(doc.querySelectorAll('image'));
    expect(images).toHaveLength(1);
    expect(images[0]!.getAttribute('href')).toBe('/assets/a.png');
  });

  it('exports a frame as the rectangle the renderer draws', async () => {
    const frame = {
      ...rectangle('frame', { ...STYLE, x: 10, y: 20, width: 400, height: 300 }),
      type: 'frame',
      title: 'Flow',
    } as unknown as DriplElement;

    const doc = await parseSvg([frame]);
    const rect = doc.querySelector('rect');

    expect(rect).not.toBeNull();
    expect(rect!.getAttribute('x')).toBe('10');
    expect(rect!.getAttribute('y')).toBe('20');
    expect(rect!.getAttribute('width')).toBe('400');
    expect(rect!.getAttribute('height')).toBe('300');
  });

  it('exports an embed through its cached preview', async () => {
    const embed = {
      ...rectangle('embed', { ...STYLE, x: 0, y: 500, width: 200, height: 120 }),
      type: 'embed',
      url: 'https://example.com',
      cachedPreview: 'data:image/png;base64,AAA',
    } as unknown as DriplElement;

    const doc = await parseSvg([embed]);
    const image = doc.querySelector('image');

    expect(image).not.toBeNull();
    expect(image!.getAttribute('href')).toBe('data:image/png;base64,AAA');
    expect(image!.getAttribute('width')).toBe('200');
  });

  it('omits an embed with no preview rather than emitting an unusable one', async () => {
    const embed = {
      ...rectangle('embed', { ...STYLE, x: 0, y: 500, width: 200, height: 120 }),
      type: 'embed',
      url: 'https://example.com',
    } as unknown as DriplElement;

    const doc = await parseSvg([embed, rectangle('kept', { ...STYLE })]);

    expect(doc.querySelector('image')).toBeNull();
    expect(doc.querySelectorAll('rect').length).toBe(1);
  });

  it('rejects an embed preview that is not an allowed image URL', async () => {
    const embed = {
      ...rectangle('embed', { ...STYLE, x: 0, y: 0, width: 200, height: 120 }),
      type: 'embed',
      url: 'https://example.com',
      cachedPreview: 'javascript:alert(1)',
    } as unknown as DriplElement;

    const doc = await parseSvg([embed]);

    expect(doc.querySelector('image')).toBeNull();
    expect(doc.documentElement.getAttribute('href')).toBeNull();
  });

  it('omits an element it cannot represent without harming the rest of the file', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('unrepresentable', { ...STYLE, x: 0, y: 0, width: 400, height: 400 }),
        type: 'text',
        text: 'no points, no text arm',
        points: [],
      } as unknown as DriplElement,
      {
        ...rectangle('kept', { ...STYLE, x: 0, y: 700, width: 50, height: 50 }),
        type: 'not-a-real-type',
      } as unknown as DriplElement,
      rectangle('real', { ...STYLE, x: 100, y: 700, width: 50, height: 50 }),
    ]);

    expect(Array.from(doc.querySelectorAll('rect')).map(node => node.getAttribute('x'))).toEqual([
      '100',
    ]);
  });
});

describe('exportToSvg: style and annotation fidelity', () => {
  it('wraps rotated elements in a rotate transform about their center', async () => {
    const doc = await parseSvg([
      rectangle('r', { ...STYLE, x: 0, y: 0, width: 100, height: 60, angle: Math.PI / 2 }),
      rectangle('plain', { ...STYLE, x: 200, y: 0, width: 10, height: 10 }),
    ]);

    const groups = Array.from(doc.querySelectorAll('g'));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.getAttribute('transform')).toBe('rotate(90 50 30)');
    expect(doc.querySelectorAll('rect')).toHaveLength(2);
  });

  it('emits dash patterns matching the canvas stroke styles', async () => {
    const doc = await parseSvg([
      rectangle('a', {
        ...STYLE,
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        strokeStyle: 'dashed',
        strokeWidth: 2,
      }),
      rectangle('b', {
        ...STYLE,
        x: 20,
        y: 0,
        width: 10,
        height: 10,
        strokeStyle: 'dotted',
        strokeWidth: 2,
      }),
      rectangle('c', {
        ...STYLE,
        x: 40,
        y: 0,
        width: 10,
        height: 10,
        strokeStyle: 'solid',
        strokeWidth: 2,
      }),
    ]);

    const rects = Array.from(doc.querySelectorAll('rect'));
    expect(rects[0]!.getAttribute('stroke-dasharray')).toBe('8 10');
    expect(rects[1]!.getAttribute('stroke-dasharray')).toBe('1.5 8');
    expect(rects[2]!.getAttribute('stroke-dasharray')).toBeNull();
  });

  it('emits arrowhead markers for headed ends and none for bare ends', async () => {
    const doc = await parseSvg([
      linear(
        'a',
        'arrow',
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
        ],
        { ...STYLE, x: 0, y: 0, arrowHeads: { start: 'none', end: 'triangle' } }
      ) as DriplElement,
    ]);

    const markers = Array.from(doc.querySelectorAll('marker'));
    expect(markers).toHaveLength(1);
    expect(markers[0]!.getAttribute('orient')).toBe('auto');
    const path = doc.querySelector('svg > path')!;
    expect(path.getAttribute('marker-end')).toMatch(/^url\(#dripl-ah-a-end\)$/);
    expect(path.getAttribute('marker-start')).toBeNull();
  });

  it('emits a start marker with auto-start-reverse so it points outward', async () => {
    const doc = await parseSvg([
      linear(
        'a',
        'arrow',
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
        ],
        { ...STYLE, x: 0, y: 0, arrowHeads: { start: 'dot', end: 'none' } }
      ) as DriplElement,
    ]);

    const marker = doc.querySelector('marker')!;
    expect(marker.getAttribute('orient')).toBe('auto-start-reverse');
    expect(marker.querySelector('circle')).not.toBeNull();
  });

  it('emits freedraw as a filled outline polygon, not a centerline', async () => {
    const doc = await parseSvg([
      linear(
        'f',
        'freedraw',
        [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 40, y: 0 },
        ],
        { ...STYLE, x: 0, y: 0, strokeWidth: 2 }
      ) as DriplElement,
    ]);

    const polygon = doc.querySelector('polygon')!;
    const count = polygon.getAttribute('points')!.split(' ').length;
    expect(count).toBeGreaterThan(6);
    expect(polygon.getAttribute('fill')).toBe('#1e1e1e');
  });

  it('emits curved and elbow arrows along their routed geometry', async () => {
    const doc = await parseSvg([
      linear(
        'c',
        'arrow',
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
        ],
        { ...STYLE, x: 0, y: 0, arrowStyle: 'curved', arrowHeads: { start: 'none', end: 'none' } }
      ) as DriplElement,
      linear(
        'e',
        'arrow',
        [
          { x: 0, y: 0 },
          { x: 40, y: 10 },
        ],
        { ...STYLE, x: 100, y: 0, arrowStyle: 'elbow', arrowHeads: { start: 'none', end: 'none' } }
      ) as DriplElement,
    ]);

    const paths = Array.from(doc.querySelectorAll('svg > path'));
    expect(paths[0]!.getAttribute('d')).toBe('M 0 0 Q 20 5 40 0');
    expect(paths[1]!.getAttribute('d')).toBe('M 100 0 L 140 0 L 140 10');
  });

  it('offsets text vertically by its verticalAlign like the canvas does', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('m', { ...STYLE, x: 0, y: 0, width: 100, height: 100 }),
        type: 'text',
        text: 'Hi',
        originalText: 'Hi',
        fontSize: 20,
        verticalAlign: 'middle',
      } as unknown as DriplElement,
    ]);

    const span = doc.querySelector('tspan')!;
    expect(span.getAttribute('y')).toBe('57.5');
  });

  it('emits frame padding and title alongside the frame rect', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('f', { ...STYLE, x: 0, y: 0, width: 200, height: 100 }),
        type: 'frame',
        title: 'Flow',
      } as unknown as DriplElement,
    ]);

    const rects = Array.from(doc.querySelectorAll('svg > rect'));
    expect(rects).toHaveLength(2);
    expect(rects[1]!.getAttribute('stroke-dasharray')).toBe('5 5');
    const texts = Array.from(doc.querySelectorAll('text'));
    expect(texts.map(t => t.textContent)).toEqual(['Flow']);
  });

  it('filters stored colors for dark slides', async () => {
    const scene = [
      rectangle('dark', { ...STYLE, x: 0, y: 0, width: 10, height: 10, strokeColor: '#1e1e1e' }),
      rectangle('light', { ...STYLE, x: 20, y: 0, width: 10, height: 10, strokeColor: '#ffffff' }),
      rectangle('color', { ...STYLE, x: 40, y: 0, width: 10, height: 10, strokeColor: '#e8462a' }),
    ];
    const light = await parseSvg(scene);
    expect(light.querySelector('rect')!.getAttribute('stroke')).toBe('#1e1e1e');

    const dark = await parseSvg(scene, { theme: 'dark' });
    const rects = Array.from(dark.querySelectorAll('svg > rect'));
    expect(rects[0]!.getAttribute('stroke')).toBe('#d3d3d3');
    expect(rects[1]!.getAttribute('stroke')).toBe('#121212');
    expect(rects[2]!.getAttribute('stroke')).toBe('#ff7961');
  });

  it('emits a resolved background rect behind the scene', async () => {
    const doc = await parseSvg([rectangle('a', { ...STYLE, x: 0, y: 0, width: 10, height: 10 })], {
      background: '#f0ede6',
    });

    const rects = Array.from(doc.querySelectorAll('svg > rect'));
    expect(rects).toHaveLength(2);
    expect(rects[0]!.getAttribute('fill')).toBe('#f0ede6');
    expect(rects[0]!.getAttribute('x')).toBe('-16');
    expect(rects[0]!.getAttribute('y')).toBe('-16');
    expect(rects[0]!.getAttribute('width')).toBe('42');
    expect(rects[0]!.getAttribute('height')).toBe('42');
    expect(rects[1]!.getAttribute('stroke')).toBe('#1e1e1e');
  });

  it('stays transparent when no background is supplied', async () => {
    const doc = await parseSvg([rectangle('a', { ...STYLE, x: 0, y: 0, width: 10, height: 10 })]);
    expect(doc.querySelectorAll('svg > rect')).toHaveLength(1);
  });

  it('clips frame members to the frame and leaves outsiders alone', async () => {
    const doc = await parseSvg([
      {
        ...rectangle('f', { ...STYLE, x: 100, y: 100, width: 200, height: 200 }),
        type: 'frame',
      } as unknown as DriplElement,
      rectangle('child', { ...STYLE, x: 150, y: 150, width: 50, height: 50, frameId: 'f' }),
      rectangle('outsider', { ...STYLE, x: 400, y: 400, width: 50, height: 50 }),
      rectangle('grouped', {
        ...STYLE,
        x: 160,
        y: 150,
        width: 10,
        height: 10,
        groupId: 'some-uuid',
      }),
    ]);

    const clipPath = doc.querySelector('clipPath');
    expect(clipPath).not.toBeNull();
    expect(clipPath!.querySelector('rect')).not.toBeNull();
    const rects = Array.from(doc.querySelectorAll('svg > rect, g[clip-path] > rect'));
    const byX = new Map(rects.map(r => [r.getAttribute('x'), r]));
    expect(byX.get('150')!.parentElement?.getAttribute('clip-path')).toBe('url(#dripl-clip-f)');
    expect(byX.get('400')!.parentElement?.getAttribute('clip-path')).toBeNull();
    expect(byX.get('160')!.parentElement?.getAttribute('clip-path')).toBeNull();
  });

  it('keeps a legacy clip in scene coordinates when both frame and child rotate', async () => {
    const doc = await parseSvg([
      rectangle('f', {
        ...STYLE,
        type: 'frame',
        x: 100,
        y: 100,
        width: 200,
        height: 200,
        angle: Math.PI / 4,
      }),
      rectangle('child', {
        ...STYLE,
        x: 150,
        y: 150,
        width: 50,
        height: 50,
        groupId: 'frame-f',
        angle: Math.PI / 2,
      }),
    ]);

    expect(doc.querySelector('clipPath > rect')?.getAttribute('transform')).toBe(
      'rotate(45 200 200)'
    );
    const clip = doc.querySelector('g[clip-path]');
    expect(clip?.getAttribute('clip-path')).toBe('url(#dripl-clip-f)');
    expect(clip?.querySelector('g')?.getAttribute('transform')).toBe('rotate(90 175 175)');
  });
});

describe('exportToSvg: determinism', () => {
  it('keeps scene order and is byte-identical for the same scene', async () => {
    const scene = [
      rectangle('c', { ...STYLE, x: 40, y: 0, width: 10, height: 10 }),
      rectangle('a', { ...STYLE, x: 0, y: 0, width: 10, height: 10 }),
      rectangle('b', { ...STYLE, x: 20, y: 0, width: 10, height: 10 }),
    ];

    const first = await svgOf(scene);
    const second = await svgOf([...scene].map(element => ({ ...element })));

    expect(second).toBe(first);
    expect(first.indexOf('x="40"')).toBeLessThan(first.indexOf('x="0"'));
    expect(first.indexOf('x="0"')).toBeLessThan(first.indexOf('x="20"'));
  });
});
