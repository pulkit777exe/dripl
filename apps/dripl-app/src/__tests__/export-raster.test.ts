import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';
import { clearTextMeasurementCache } from '@/renderer/interactiveScene';
import { renderStaticScene } from '@dripl/element/staticScene';
import { exportToPng, generateThumbnail } from '@/utils/export/raster';
import {
  createRecordingContext,
  fillTexts,
  type RecordingContext,
} from './helpers/canvas-recorder';
import { linear, rectangle } from './helpers/elements';

const stubs = vi.hoisted(() => ({
  calls: [] as Array<{
    elements: DriplElement[];
    viewport: { x: number; y: number; width: number; height: number; zoom: number };
    config: Record<string, unknown>;
  }>,
  mode: 'capture' as 'capture' | 'render',
}));

vi.mock('@dripl/element/staticScene', async importOriginal => {
  const actual = await importOriginal<typeof import('@dripl/element/staticScene')>();
  return {
    ...actual,
    renderStaticScene: (
      canvas: HTMLCanvasElement,
      elements: DriplElement[],
      viewport: {
        x: number;
        y: number;
        width: number;
        height: number;
        zoom: number;
      },
      config: Record<string, unknown>
    ) => {
      stubs.calls.push({ elements, viewport, config });
      if (stubs.mode === 'capture') return;
      return (
        actual.renderStaticScene as unknown as (
          canvas: HTMLCanvasElement,
          elements: DriplElement[],
          viewport: {
            x: number;
            y: number;
            width: number;
            height: number;
            zoom: number;
          },
          config: Record<string, unknown>
        ) => unknown
      )(canvas, elements, viewport, config);
    },
  };
});

interface Viewport {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom: number;
}

interface RenderOptions {
  elements: DriplElement[];
  viewport: Viewport;
  config: {
    gridEnabled: boolean;
    gridSize: number;
    zoom: number;
    theme: 'light' | 'dark';
    dpr: number;
    elements: DriplElement[];
  };
}

let rec: RecordingContext;
let canvases: HTMLCanvasElement[];
let toBlob: ReturnType<typeof vi.spyOn>;
let toDataURL: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stubs.calls = [];
  stubs.mode = 'capture';
  clearTextMeasurementCache();
  rec = createRecordingContext({ textWidths: { Hello: 50 }, defaultCharWidth: 4 });
  canvases = [];

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement
  ) {
    canvases.push(this);
    return rec.ctx;
  });
  toBlob = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((callback: BlobCallback, type?: string) => {
      callback(new Blob(['png-bytes'], { type: type ?? 'image/png' }));
    });
  toDataURL = vi
    .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/jpeg;base64,DATURL');
});

afterEach(() => {
  clearTextMeasurementCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function rendered(): RenderOptions {
  expect(stubs.calls).toHaveLength(1);
  return stubs.calls[0] as unknown as RenderOptions;
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function margins(options: RenderOptions) {
  const xs = options.elements.map(element => element.x);
  const ys = options.elements.map(element => element.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs.map((x, i) => x + options.elements[i]!.width));
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys.map((y, i) => y + options.elements[i]!.height));
  const { viewport } = options;
  return {
    left: viewport.x + minX * viewport.zoom,
    right: viewport.width - (viewport.x + maxX * viewport.zoom),
    top: viewport.y + minY * viewport.zoom,
    bottom: viewport.height - (viewport.y + maxY * viewport.zoom),
  };
}

const SCENE: DriplElement[] = [
  rectangle('a', { x: 10, y: 20, width: 100, height: 60, strokeWidth: 0 }),
  rectangle('b', { x: -30, y: 5, width: 40, height: 40, strokeWidth: 0 }),
];

describe('exportToPng', () => {
  it('sizes the canvas from the scene bounds at the requested scale, padding included', async () => {
    await exportToPng(SCENE);

    expect(canvases[0]!.width).toBe(344);
    expect(canvases[0]!.height).toBe(214);
    expect(rendered().viewport).toEqual({
      x: 92,
      y: 22,
      width: 344,
      height: 214,
      zoom: 2,
    });
  });

  it('honours an explicit scale instead of fitting', async () => {
    await exportToPng(SCENE, { scale: 0.5 });

    expect(canvases[0]!.width).toBe(86);
    expect(canvases[0]!.height).toBe(54);
    expect(rendered().viewport.zoom).toBe(0.5);
  });

  it('keeps the scene inside the canvas: content is centred and nothing is cropped', async () => {
    await exportToPng(SCENE);

    const edges = margins(rendered());
    expect(edges.left).toBeGreaterThan(0);
    expect(edges.right).toBeGreaterThan(0);
    expect(edges.top).toBeGreaterThan(0);
    expect(edges.bottom).toBeGreaterThan(0);
    expect(edges.left).toBeCloseTo(32, 9);
    expect(edges.right).toBeCloseTo(32, 9);
  });

  it('fits content to a requested size, centring it with equal margins', async () => {
    await exportToPng(SCENE, { customWidth: 400, customHeight: 400 });

    const options = rendered();
    expect(canvases[0]!.width).toBe(400);
    expect(canvases[0]!.height).toBe(400);
    expect(options.viewport.zoom).toBeGreaterThan(0);

    const edges = margins(options);
    expect(edges.left).toBeCloseTo(edges.right, 9);
    expect(edges.top).toBeCloseTo(edges.bottom, 9);
    expect(edges.left).toBeGreaterThanOrEqual(0);
  });

  it('caps a requested size at 8192px so a huge request cannot allocate a huge bitmap', async () => {
    await exportToPng(SCENE, { customWidth: 20_000, customHeight: 20_000 });

    expect(canvases[0]!.width).toBe(8192);
    expect(canvases[0]!.height).toBe(8192);
  });

  it('ignores a custom size that is zero, negative or non-finite', async () => {
    for (const options of [
      { customWidth: 0, customHeight: 0 },
      { customWidth: -100, customHeight: -1 },
      { customWidth: Number.NaN, customHeight: Number.NaN },
      { customWidth: Number.POSITIVE_INFINITY },
    ]) {
      stubs.calls = [];
      await exportToPng(SCENE, options);
      expect(canvases.at(-1)!.width).toBe(344);
      expect(canvases.at(-1)!.height).toBe(214);
      expect(rendered().viewport.zoom).toBe(2);
    }
  });

  it('keeps a bitmap of positive size when the requested box is smaller than the padding', async () => {
    await exportToPng(SCENE, { customWidth: 10, customHeight: 10 });

    expect(rendered().viewport.zoom).toBe(0.01);
    expect(canvases[0]!.width).toBeGreaterThan(0);
    expect(canvases[0]!.height).toBeGreaterThan(0);
  });

  it('paints the requested background across the whole canvas', async () => {
    await exportToPng(SCENE, { background: 'rgba(0,0,0,0)' });

    const fill = rec.argLists('fillRect')[0]!;
    expect(fill).toEqual([0, 0, 344, 214]);
    expect(rec.calls('fillRect')[0]!.style.fillStyle).toBe('rgba(0,0,0,0)');
  });

  it('hands the renderer every scene element and a light, gridless config', async () => {
    await exportToPng(SCENE);

    const options = rendered();
    expect(options.elements).toHaveLength(2);
    expect(options.elements.map(element => element.id)).toEqual(['a', 'b']);
    expect(options.viewport.width).toBe(344);
    expect(options.viewport.height).toBe(214);
    expect(options.config.gridEnabled).toBe(false);
    expect(options.config.dpr).toBe(1);
    expect(options.config.theme).toBe('light');
    expect(options.config.zoom).toBe(2);
  });

  it('renders with the requested dark theme and the caller-resolved background', async () => {
    await exportToPng(SCENE, { theme: 'dark', background: '#1c1a17' });

    expect(rendered().config.theme).toBe('dark');
    expect(rec.calls('fillRect')[0]!.style.fillStyle).toBe('#1c1a17');
  });

  it('actually draws the scene, so a wrong viewport cannot pass unnoticed', async () => {
    stubs.mode = 'render';
    const scene = [
      ...SCENE,
      linear(
        'edge',
        'arrow',
        [
          { x: -30, y: 5 },
          { x: 110, y: 80 },
        ],
        { strokeWidth: 0 }
      ),
    ];

    await exportToPng(scene);

    const options = rendered();
    expect(rec.countOf('moveTo')).toBeGreaterThan(0);

    rec.reset();
    renderStaticScene(
      canvases.at(-1)!,
      scene,
      { ...options.viewport, x: 100_000 },
      { ...options.config, elements: scene }
    );
    expect(rec.countOf('moveTo')).toBe(0);
  });

  it('renders text through the export path', async () => {
    stubs.mode = 'render';
    const scene = [
      {
        ...rectangle('label', { x: 0, y: 0, width: 100, height: 40, strokeWidth: 0 }),
        type: 'text',
        text: 'Hello',
        originalText: 'Hello',
        fontSize: 20,
        fontFamily: 'Caveat',
      },
    ] as unknown as DriplElement[];

    await exportToPng(scene);

    expect(fillTexts(rec).map(([text]) => text)).toEqual(['Hello']);
  });

  it('returns a PNG blob', async () => {
    const blob = await exportToPng(SCENE);

    expect(blob.type).toBe('image/png');
    expect(toBlob).toHaveBeenCalledTimes(1);
  });

  it('rejects rather than resolving a null blob', async () => {
    toBlob.mockImplementation((callback: BlobCallback) => callback(null));

    await expect(exportToPng(SCENE)).rejects.toThrow(/PNG export failed/);
  });

  it('rejects with a named error when the 2D context is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    await expect(exportToPng(SCENE)).rejects.toThrow(
      /Unable to initialize canvas context for export/
    );
    expect(stubs.calls).toHaveLength(0);
  });

  it('exports an empty scene at a finite size instead of dividing by zero', async () => {
    await exportToPng([]);

    const { viewport } = rendered();
    expect(viewport.width).toBe(66);
    expect(viewport.height).toBe(66);
    for (const value of [viewport.x, viewport.y, viewport.zoom, viewport.width]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(canvases[0]!.width).toBeGreaterThan(0);
    expect(canvases[0]!.height).toBeGreaterThan(0);
  });

  it('is deterministic: the same scene always yields the same bitmap geometry', async () => {
    const first = await exportToPng(SCENE);
    const firstOptions = rendered();
    stubs.calls = [];
    const second = await exportToPng([...SCENE].map(element => ({ ...element })));

    expect(stubs.calls[0]).toEqual(firstOptions);
    expect(canvases[1]!.width).toBe(canvases[0]!.width);
    expect(canvases[1]!.height).toBe(canvases[0]!.height);
    expect(await readBlob(second)).toBe(await readBlob(first));
  });

  it('sizes from the scene bounds, not from the order the elements arrive in', async () => {
    await exportToPng(SCENE);
    const forward = rendered();
    const forwardSize = [canvases[0]!.width, canvases[0]!.height];

    stubs.calls = [];
    await exportToPng([...SCENE].reverse());

    expect(rendered().viewport).toEqual(forward.viewport);
    expect([canvases[1]!.width, canvases[1]!.height]).toEqual(forwardSize);
  });
});

describe('generateThumbnail', () => {
  it('fits the scene inside the requested box and never enlarges it', async () => {
    await generateThumbnail(SCENE, { width: 400, height: 300 });

    const options = rendered();
    const bounds = { width: 140, height: 75 };
    expect(options.viewport.zoom).toBe(
      Math.min((400 - 32) / bounds.width, (300 - 32) / bounds.height, 1)
    );
    expect(options.viewport.zoom).toBe(1);
    expect(canvases[0]!.width).toBe(172);
    expect(canvases[0]!.height).toBe(107);
  });

  it('defaults to a 400x300 box', async () => {
    const wide = [rectangle('wide', { ...SCENE[0]!, x: 0, y: 0, width: 1000, height: 100 })];

    await generateThumbnail(wide);

    const options = rendered();
    expect(options.viewport.width).toBe(380);
    expect(options.viewport.height).toBe(49);
  });

  it('returns a JPEG data URL, which is what the preview column stores', async () => {
    const url = await generateThumbnail(SCENE);

    expect(url).toMatch(/^data:image\/jpeg;base64,/);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.8);
  });

  it('keeps the scene inside the thumbnail with padding on all four sides', async () => {
    await generateThumbnail(SCENE, { width: 400, height: 600 });

    const edges = margins(rendered());
    expect(edges.left).toBeCloseTo(16, 9);
    expect(edges.right).toBeCloseTo(16, 9);
    expect(edges.top).toBeCloseTo(16, 9);
    expect(edges.bottom).toBeCloseTo(16, 9);
  });

  it('returns an empty string when the 2D context is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    await expect(generateThumbnail(SCENE)).resolves.toBe('');
    expect(stubs.calls).toHaveLength(0);
  });

  it('thumbnails an empty scene at a finite size', async () => {
    await generateThumbnail([]);

    const { viewport } = rendered();
    expect(Number.isFinite(viewport.zoom)).toBe(true);
    expect(Number.isFinite(viewport.width)).toBe(true);
    expect(Number.isFinite(viewport.height)).toBe(true);
    expect(viewport.width).toBeGreaterThan(0);
    expect(viewport.height).toBeGreaterThan(0);
  });
});

describe('raster export canvas plumbing', () => {
  it('exports through an HTMLCanvasElement toBlob even when OffscreenCanvas exists', async () => {
    vi.stubGlobal('OffscreenCanvas', function () {
      throw new Error('export must not construct an OffscreenCanvas');
    });

    const blob = await exportToPng(SCENE);

    expect(blob.type).toBe('image/png');
    expect(toBlob).toHaveBeenCalledTimes(1);
  });

  it('returns a JPEG data URL from the thumbnail path without any blob round-trip', async () => {
    vi.stubGlobal('OffscreenCanvas', function () {
      throw new Error('export must not construct an OffscreenCanvas');
    });

    const url = await generateThumbnail(SCENE);

    expect(url).toMatch(/^data:image\/jpeg;base64,/);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.8);
  });
});
