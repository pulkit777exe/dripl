export type CallTally = Record<string, number>;

export interface CountingHost {
  readonly canvas: HTMLCanvasElement;
  readonly visible: CallTally;
  readonly offscreen: CallTally;
  offscreenCanvases: number;
  offscreenPixels: number;
  reset(): void;
  total(tally: CallTally): number;
  dispose(): void;
}

function emptyTally(): CallTally {
  return {};
}

export function tallyTotal(tally: CallTally): number {
  let total = 0;
  for (const value of Object.values(tally)) total += value;
  return total;
}

function measureText(text: string): TextMetrics {
  return {
    width: text.length * 8,
    actualBoundingBoxAscent: 12,
    actualBoundingBoxDescent: 4,
    actualBoundingBoxLeft: 0,
    actualBoundingBoxRight: text.length * 8,
    alphabeticBaseline: 0,
    emHeightAscent: 12,
    emHeightDescent: 4,
    ideographicBaseline: 0,
  } as TextMetrics;
}

const VALUE_RETURNING = new Set<string>([
  'measureText',
  'getLineDash',
  'isPointInPath',
  'isPointInStroke',
  'createPattern',
  'createImageData',
  'getImageData',
  'getTransform',
]);

const NON_CALL_PROPS = new Set<string>(['then', 'constructor']);

export function makeCountingContext(tally: CallTally): CanvasRenderingContext2D {
  const base: Record<string, unknown> = {
    canvas: null,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'inherit',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineDashOffset: 0,
    filter: 'none',
    imageSmoothingEnabled: true,
    shadowBlur: 0,
    shadowColor: 'rgba(0, 0, 0, 0)',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  };

  return new Proxy(base, {
    get(target, property) {
      if (typeof property === 'symbol') return Reflect.get(target, property);
      if (property in target) return Reflect.get(target, property);
      if (property === 'measureText') {
        return (text: string): TextMetrics => {
          tally.measureText = (tally.measureText ?? 0) + 1;
          return measureText(text);
        };
      }
      if (NON_CALL_PROPS.has(property)) return undefined;
      if (VALUE_RETURNING.has(property)) {
        return (): unknown => {
          tally[property] = (tally[property] ?? 0) + 1;
          return property === 'getLineDash' ? [] : false;
        };
      }
      return (...args: unknown[]): undefined => {
        tally[property] = (tally[property] ?? 0) + 1;
        void args;
        return undefined;
      };
    },
    set(target, property, value) {
      if (typeof property === 'symbol') return Reflect.set(target, property, value);
      target[property] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

export interface CountingHostOptions {
  width?: number;
  height?: number;
  dpr?: number;
}

export function createCountingHost(options: CountingHostOptions = {}): CountingHost {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const dpr = options.dpr ?? 1;

  const visibleTally = emptyTally();
  const offscreenTally = emptyTally();

  const visibleCtx = makeCountingContext(visibleTally);
  const canvas = {
    width: Math.floor(width * dpr),
    height: Math.floor(height * dpr),
    style: { width: `${width}px`, height: `${height}px` } as CSSStyleDeclaration,
    getContext: (kind: string): CanvasRenderingContext2D | null =>
      kind === '2d' ? visibleCtx : null,
  } as unknown as HTMLCanvasElement;

  const globalHolder = globalThis as unknown as { OffscreenCanvas?: unknown };
  const previousOffscreenCanvas = globalHolder.OffscreenCanvas;
  const host: CountingHost = {
    canvas,
    visible: visibleTally,
    offscreen: offscreenTally,
    offscreenCanvases: 0,
    offscreenPixels: 0,
    reset() {
      for (const key of Object.keys(visibleTally)) delete visibleTally[key];
      for (const key of Object.keys(offscreenTally)) delete offscreenTally[key];
      host.offscreenCanvases = 0;
      host.offscreenPixels = 0;
    },
    total: tallyTotal,
    dispose() {
      if (previousOffscreenCanvas === undefined) delete globalHolder.OffscreenCanvas;
      else globalHolder.OffscreenCanvas = previousOffscreenCanvas;
    },
  };

  class CountingOffscreenCanvas {
    width: number;
    height: number;
    private readonly ctx: CanvasRenderingContext2D;
    constructor(offscreenWidth: number, offscreenHeight: number) {
      this.width = offscreenWidth;
      this.height = offscreenHeight;
      host.offscreenCanvases += 1;
      host.offscreenPixels += offscreenWidth * offscreenHeight;
      this.ctx = makeCountingContext(offscreenTally);
    }
    getContext(): CanvasRenderingContext2D {
      return this.ctx;
    }
  }
  globalHolder.OffscreenCanvas = CountingOffscreenCanvas;

  return host;
}
