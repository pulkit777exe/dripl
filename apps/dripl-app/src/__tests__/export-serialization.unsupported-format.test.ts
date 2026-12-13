import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';
import type { ExportFormat } from '@/components/canvas/export/exportTypes';
import { exportCanvas } from '@/utils/export/serialization';

interface ExportOptions {
  scale?: number;
  background?: string;
  padding?: number;
  customWidth?: number;
  customHeight?: number;
  appState?: Record<string, unknown>;
}

type DispatcherFormat = Parameters<typeof exportCanvas>[0];
type WriterName = 'png' | 'svg' | 'dripl';

const writers = vi.hoisted(() => {
  const calls = { png: [] as unknown[][], svg: [] as unknown[][], dripl: [] as unknown[][] };
  return {
    calls,
    exportToPng: (elements: unknown, options?: unknown) => {
      calls.png.push([elements, options]);
      return Promise.resolve(new Blob(['png-bytes'], { type: 'image/png' }));
    },
    exportToSvg: (elements: unknown, options?: unknown) => {
      calls.svg.push([elements, options]);
      return new Blob(['<svg/>'], { type: 'image/svg+xml' });
    },
    exportToDripl: (elements: unknown, appState?: unknown) => {
      calls.dripl.push([elements, appState]);
      return new Blob(['dripl-bytes'], { type: 'application/json' });
    },
  };
});

vi.mock('@/utils/export/raster', () => ({
  exportToPng: writers.exportToPng,
  generateThumbnail: (): Promise<string> => Promise.resolve(''),
}));

vi.mock('@/utils/export/vector', () => ({ exportToSvg: writers.exportToSvg }));

vi.mock('@/utils/export/native', async importOriginal => {
  const actual = await importOriginal<typeof import('@/utils/export/native')>();
  return { ...actual, exportToDripl: writers.exportToDripl };
});

const rect = (id: string): DriplElement =>
  ({ id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10 }) as DriplElement;

function uncheckedFormat(format: string): DispatcherFormat {
  return format as DispatcherFormat;
}

function writerCallCounts(): Record<WriterName, number> {
  return {
    png: writers.calls.png.length,
    svg: writers.calls.svg.length,
    dripl: writers.calls.dripl.length,
  };
}

beforeEach(() => {
  writers.calls.png.length = 0;
  writers.calls.svg.length = 0;
  writers.calls.dripl.length = 0;
});

describe('exportCanvas — supported formats still route to their own writer', () => {
  const cases: Array<{ format: DispatcherFormat; writer: WriterName }> = [
    { format: 'png', writer: 'png' },
    { format: 'svg', writer: 'svg' },
    { format: 'dripl', writer: 'dripl' },
  ];

  it.each(cases)(
    'routes $format to the $writer writer and no other',
    async ({ format, writer }) => {
      const elements = [rect('a')];
      const options: ExportOptions = { scale: 2, background: '#101010', appState: { zoom: 2 } };

      const blob = await Promise.resolve(exportCanvas(format, elements, options));

      expect(writerCallCounts()).toEqual({
        png: writer === 'png' ? 1 : 0,
        svg: writer === 'svg' ? 1 : 0,
        dripl: writer === 'dripl' ? 1 : 0,
      });
      expect(blob.type).toBe(
        writer === 'png' ? 'image/png' : writer === 'svg' ? 'image/svg+xml' : 'application/json'
      );
      const forwarded = {
        png: writers.calls.png[0]?.[0],
        svg: writers.calls.svg[0]?.[0],
        dripl: writers.calls.dripl[0]?.[0],
      };
      expect(forwarded[writer]).toBe(elements);
    }
  );

  it('routes json to the JSON serialiser, and to nothing else', async () => {
    const elements = [rect('a')];
    const blob = await Promise.resolve(exportCanvas('json', elements));

    expect(blob.type).toBe('application/json');
    expect(writerCallCounts()).toEqual({ png: 0, svg: 0, dripl: 0 });
  });
});

describe('exportCanvas — terminal rejection', () => {
  const unhandled: readonly string[] = ['pdf', 'clipboard', 'PDF', 'json5', ''];

  it.each(unhandled)('rejects "%s" instead of serialising it', format => {
    expect(() => exportCanvas(uncheckedFormat(format), [rect('a')])).toThrow(
      /unsupported export format/i
    );
    expect(writerCallCounts()).toEqual({ png: 0, svg: 0, dripl: 0 });
  });

  it('names the offending value, so the log says which format was refused', () => {
    expect(() => exportCanvas(uncheckedFormat('pdf'), [rect('a')])).toThrow(
      'Unsupported export format: "pdf"'
    );
  });

  it('throws synchronously rather than returning a value or a pending promise', () => {
    let returned: unknown = 'no call was made';
    expect(() => {
      returned = exportCanvas(uncheckedFormat('pdf'), [rect('a')]);
    }).toThrow();
    expect(returned).toBe('no call was made');
  });

  it('refuses a format the caller forgot to handle, so a moved early return cannot guard it', () => {
    const wide: ExportFormat = 'pdf';
    const dispatchWithoutTheEarlyReturn = (
      format: ExportFormat,
      elements: DriplElement[]
    ): Promise<Blob> | Blob => exportCanvas(format as DispatcherFormat, elements);

    expect(() => dispatchWithoutTheEarlyReturn(wide, [rect('a')])).toThrow(
      /unsupported export format: "pdf"/i
    );
    expect(writerCallCounts()).toEqual({ png: 0, svg: 0, dripl: 0 });
  });
});
