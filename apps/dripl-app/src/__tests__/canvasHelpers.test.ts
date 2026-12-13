import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyStrokeStyle,
  computeBoundingBox,
  createCanvas,
  downloadBlob,
} from '../../utils/canvas-helpers';
import { createRecordingContext } from './helpers/canvas-recorder';

describe('applyStrokeStyle', () => {
  it('maps dashed and dotted to two different dash patterns', () => {
    const dashed = createRecordingContext();
    applyStrokeStyle(dashed.ctx, 'dashed');
    const dotted = createRecordingContext();
    applyStrokeStyle(dotted.ctx, 'dotted');

    expect(dashed.style().lineDash).toEqual([10, 5]);
    expect(dotted.style().lineDash).toEqual([2, 3]);
    expect(dashed.style().lineDash).not.toEqual(dotted.style().lineDash);
  });

  it('clears a previously set dash pattern for a solid stroke style', () => {
    const rec = createRecordingContext();
    applyStrokeStyle(rec.ctx, 'dashed');
    expect(rec.style().lineDash).toEqual([10, 5]);

    applyStrokeStyle(rec.ctx, 'solid');

    expect(rec.style().lineDash).toEqual([]);
    expect(rec.countOf('setLineDash')).toBe(2);
  });

  it('treats an undefined stroke style as solid and clears the dash pattern', () => {
    const rec = createRecordingContext();
    applyStrokeStyle(rec.ctx, 'dotted');
    expect(rec.style().lineDash).toEqual([2, 3]);

    applyStrokeStyle(rec.ctx, undefined);

    expect(rec.style().lineDash).toEqual([]);
    expect(rec.countOf('setLineDash')).toBe(2);
  });

  it('treats an unrecognised stroke style as solid', () => {
    const rec = createRecordingContext();
    applyStrokeStyle(rec.ctx, 'dashed');

    applyStrokeStyle(rec.ctx, 'solidd');

    expect(rec.style().lineDash).toEqual([]);
  });

  it('issues exactly one setLineDash call per invocation for every style', () => {
    for (const style of ['dashed', 'dotted', 'solid', undefined] as const) {
      const rec = createRecordingContext();
      applyStrokeStyle(rec.ctx, style);
      expect(rec.countOf('setLineDash')).toBe(1);
    }
  });
});

describe('computeBoundingBox', () => {
  it('returns the union of the element rectangles', () => {
    const box = computeBoundingBox([
      { x: 10, y: 20, width: 30, height: 40 },
      { x: 100, y: 5, width: 10, height: 10 },
      { x: -50, y: 200, width: 60, height: 20 },
    ]);

    expect(box).toEqual({ minX: -50, minY: 5, maxX: 110, maxY: 220 });
  });

  it('returns the element itself for a single rectangle', () => {
    const box = computeBoundingBox([{ x: 7, y: 9, width: 3, height: 5 }]);

    expect(box).toEqual({ minX: 7, minY: 9, maxX: 10, maxY: 14 });
  });

  it('produces a box that contains every input rectangle', () => {
    const elements = [
      { x: -25, y: -10, width: 40, height: 5 },
      { x: 0, y: 0, width: 1, height: 1 },
      { x: 300, y: 250, width: 50, height: 50 },
    ];

    const box = computeBoundingBox(elements);

    for (const el of elements) {
      expect(box.minX).toBeLessThanOrEqual(el.x);
      expect(box.minY).toBeLessThanOrEqual(el.y);
      expect(box.maxX).toBeGreaterThanOrEqual(el.x + el.width);
      expect(box.maxY).toBeGreaterThanOrEqual(el.y + el.height);
    }
  });

  it('reports the untouched sentinels for an empty element list', () => {
    const box = computeBoundingBox([]);

    expect(box).toEqual({
      minX: Infinity,
      minY: Infinity,
      maxX: -Infinity,
      maxY: -Infinity,
    });
  });

  it('measures max from x + width so a zero-width element contributes its x', () => {
    const box = computeBoundingBox([
      { x: 100, y: 100, width: 0, height: 0 },
      { x: 20, y: 20, width: 10, height: 10 },
    ]);

    expect(box.maxX).toBe(100);
    expect(box.maxY).toBe(100);
    expect(box.minX).toBe(20);
    expect(box.minY).toBe(20);
  });

  it('tracks the origin with min and the far edge with max', () => {
    const box = computeBoundingBox([{ x: 40, y: 60, width: 10, height: 20 }]);

    expect(box.minX).toBe(40);
    expect(box.minY).toBe(60);
    expect(box.maxX).toBe(50);
    expect(box.maxY).toBe(80);
    expect(box.minX).toBeLessThan(box.maxX);
    expect(box.minY).toBeLessThan(box.maxY);
  });
});

describe('createCanvas', () => {
  it('returns the very context getContext yielded for the canvas it created', () => {
    const sentinel = {} as CanvasRenderingContext2D;
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(sentinel);

    const { canvas, ctx } = createCanvas(320, 240);

    expect(canvas).toBeInstanceOf(HTMLCanvasElement);
    expect(getContext).toHaveBeenCalledTimes(1);
    expect(getContext).toHaveBeenCalledWith('2d');
    expect(ctx).toBe(sentinel);
  });

  it('passes a null context straight through when the runtime has no 2d support', () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    const { ctx } = createCanvas(8, 8);

    expect(getContext).toHaveBeenCalledWith('2d');
    expect(ctx).toBeNull();
  });

  it('sets both dimensions on the fallback canvas', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    const { canvas } = createCanvas(11, 22);

    if (!(canvas instanceof HTMLCanvasElement)) {
      throw new Error('expected the HTMLCanvasElement fallback branch');
    }
    expect(canvas.getAttribute('width')).toBe('11');
    expect(canvas.getAttribute('height')).toBe('22');
    expect(canvas.width).toBe(11);
    expect(canvas.height).toBe(22);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses OffscreenCanvas when the runtime provides it', () => {
    const sentinel = {} as CanvasRenderingContext2D;
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext(id: string): CanvasRenderingContext2D | null {
        return id === '2d' ? sentinel : null;
      }
    }
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
    const htmlGetContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');

    const { canvas, ctx } = createCanvas(64, 48);

    expect(canvas).toBeInstanceOf(FakeOffscreenCanvas);
    expect(ctx).toBe(sentinel);
    expect(htmlGetContext).not.toHaveBeenCalled();
    expect(canvas).not.toBeInstanceOf(HTMLCanvasElement);
  });

  it('passes width and height to OffscreenCanvas in order', () => {
    const seen: Array<[number, number]> = [];
    class RecordingOffscreenCanvas {
      constructor(width: number, height: number) {
        seen.push([width, height]);
      }
      getContext(): null {
        return null;
      }
    }
    vi.stubGlobal('OffscreenCanvas', RecordingOffscreenCanvas);

    const { ctx } = createCanvas(128, 256);

    expect(seen).toEqual([[128, 256]]);
    expect(ctx).toBeNull();
  });
});

describe('downloadBlob', () => {
  interface ClickRecord {
    href: string;
    download: string;
    inDocumentAtClick: boolean;
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function installDownloadProbe(objectUrl: string) {
    const order: string[] = [];
    const clicks: ClickRecord[] = [];
    const revoked: string[] = [];
    const anchors: HTMLAnchorElement[] = [];

    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      order.push('create');
      return objectUrl;
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {
      order.push('revoke');
      revoked.push(objectUrl);
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      order.push('click');
      anchors.push(this);
      clicks.push({
        href: this.href,
        download: this.download,
        inDocumentAtClick: document.body.contains(this),
      });
    });

    return {
      create,
      revoke,
      click,
      order,
      clicks,
      revoked,
      anchors,
    };
  }

  it('clicks an anchor carrying the blob url and the requested filename', () => {
    const probe = installDownloadProbe('blob:dripl-1');
    const blob = new Blob(['payload'], { type: 'text/plain' });

    downloadBlob(blob, 'scene.json');

    expect(probe.create).toHaveBeenCalledTimes(1);
    expect(probe.create).toHaveBeenCalledWith(blob);
    expect(probe.clicks).toEqual([
      { href: 'blob:dripl-1', download: 'scene.json', inDocumentAtClick: true },
    ]);
  });

  it('removes the anchor from the document again once the click has been issued', () => {
    const probe = installDownloadProbe('blob:dripl-2');

    downloadBlob(new Blob(['x']), 'a.txt');

    expect(probe.clicks).toHaveLength(1);
    expect(probe.clicks[0]!.inDocumentAtClick).toBe(true);
    expect(probe.anchors).toHaveLength(1);
    expect(document.body.contains(probe.anchors[0]!)).toBe(false);
    expect(document.body.querySelector('a[download]')).toBeNull();
  });

  it('revokes the object url only after the anchor has been clicked', () => {
    const probe = installDownloadProbe('blob:dripl-3');

    downloadBlob(new Blob(['x']), 'a.txt');

    expect(probe.order).toEqual(['create', 'click', 'revoke']);
    expect(probe.revoked).toEqual(['blob:dripl-3']);
    expect(probe.clicks[0]!.href).toBe(probe.revoked[0]);
  });

  it('mints a fresh object url per call', () => {
    const urls = ['blob:dripl-a', 'blob:dripl-b'];
    let index = 0;
    const revoked: string[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => urls[index++]!);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revoked.push(url);
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadBlob(new Blob(['one']), 'one.txt');
    downloadBlob(new Blob(['two']), 'two.txt');

    expect(revoked).toEqual(['blob:dripl-a', 'blob:dripl-b']);
  });
});
