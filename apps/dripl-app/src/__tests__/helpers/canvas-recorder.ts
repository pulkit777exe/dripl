export interface RecordedStyle {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineCap: string;
  lineJoin: string;
  lineDash: number[];
}

export interface RecordedOp {
  method: string;
  args: readonly unknown[];
  style: RecordedStyle;
  depth: number;
  phase: number;
}

export interface RecordingContext {
  ctx: CanvasRenderingContext2D;
  ops: RecordedOp[];
  calls(method: string): RecordedOp[];
  argLists(method: string): unknown[][];
  countOf(method: string): number;
  reset(): void;
  style(): RecordedStyle;
}

const RECORDED_METHODS = [
  'beginPath',
  'closePath',
  'moveTo',
  'lineTo',
  'arc',
  'arcTo',
  'ellipse',
  'rect',
  'roundRect',
  'quadraticCurveTo',
  'bezierCurveTo',
  'fill',
  'stroke',
  'clip',
  'fillRect',
  'strokeRect',
  'clearRect',
  'fillText',
  'strokeText',
  'drawImage',
  'translate',
  'rotate',
  'scale',
  'transform',
] as const;

export interface RecordingContextOptions {
  textWidths?: Record<string, number>;
  defaultCharWidth?: number;
}

export function createRecordingContext(options: RecordingContextOptions = {}): RecordingContext {
  const { textWidths = {}, defaultCharWidth = 0 } = options;

  const ops: RecordedOp[] = [];
  const stateStack: RecordedStyle[] = [];
  let phase = 0;

  const state: RecordedStyle = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDash: [],
  };

  const snapshot = (): RecordedStyle => ({ ...state, lineDash: [...state.lineDash] });

  function record(method: string, ...args: unknown[]): void {
    ops.push({ method, args, style: snapshot(), depth: stateStack.length, phase });
  }

  const fake: Record<string, unknown> = {};

  for (const method of RECORDED_METHODS) {
    fake[method] = (...args: unknown[]) => record(method, ...args);
  }

  fake.save = () => {
    stateStack.push(snapshot());
    record('save');
  };

  fake.restore = () => {
    record('restore');
    const previous = stateStack.pop();
    if (previous) Object.assign(state, previous, { lineDash: [...previous.lineDash] });
  };

  fake.setTransform = (...args: unknown[]) => {
    phase += 1;
    record('setTransform', ...args);
  };

  fake.setLineDash = (...args: unknown[]) => {
    const [segments] = args as [number[] | undefined];
    state.lineDash = segments ? [...segments] : [];
    record('setLineDash', ...args);
  };

  fake.getLineDash = () => [...state.lineDash];

  fake.measureText = (text: string) => {
    record('measureText', text);
    const width = textWidths[text] ?? text.length * defaultCharWidth;
    return { width } as TextMetrics;
  };

  fake.createLinearGradient = () => ({ addColorStop: () => {} });
  fake.createRadialGradient = () => ({ addColorStop: () => {} });
  fake.direction = 'inherit';
  fake.globalCompositeOperation = 'source-over';

  for (const key of [
    'fillStyle',
    'strokeStyle',
    'lineWidth',
    'globalAlpha',
    'font',
    'textAlign',
    'textBaseline',
    'lineCap',
    'lineJoin',
  ] as const) {
    Object.defineProperty(fake, key, {
      get: () => state[key],
      set: (value: unknown) => {
        state[key] = value as never;
      },
      enumerable: true,
      configurable: true,
    });
  }

  const ctx = fake as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    ops,
    calls: (method: string) => ops.filter(op => op.method === method),
    argLists: (method: string) => ops.filter(op => op.method === method).map(op => [...op.args]),
    countOf: (method: string) => ops.filter(op => op.method === method).length,
    reset: () => {
      ops.length = 0;
      stateStack.length = 0;
      phase = 0;
    },
    style: snapshot,
  };
}

export function arcs(rec: RecordingContext): number[][] {
  return rec.argLists('arc').map(args => args.map(value => Number(value)));
}

export function lineTos(rec: RecordingContext): Array<[number, number]> {
  return rec.argLists('lineTo').map(args => [Number(args[0]), Number(args[1])] as [number, number]);
}

export function moveTos(rec: RecordingContext): Array<[number, number]> {
  return rec.argLists('moveTo').map(args => [Number(args[0]), Number(args[1])] as [number, number]);
}

export function rects(rec: RecordingContext): Array<[number, number, number, number]> {
  return rec
    .argLists('rect')
    .map(
      args =>
        [Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3])] as [
          number,
          number,
          number,
          number,
        ]
    );
}

export function strokeRects(rec: RecordingContext): Array<[number, number, number, number]> {
  return rec
    .argLists('strokeRect')
    .map(
      args =>
        [Number(args[0]), Number(args[1]), Number(args[2]), Number(args[3])] as [
          number,
          number,
          number,
          number,
        ]
    );
}

export function fillTexts(rec: RecordingContext): Array<[string, number, number]> {
  return rec
    .argLists('fillText')
    .map(args => [String(args[0]), Number(args[1]), Number(args[2])] as [string, number, number]);
}

export function translates(rec: RecordingContext): Array<[number, number]> {
  return rec
    .argLists('translate')
    .map(args => [Number(args[0]), Number(args[1])] as [number, number]);
}

export function rotates(rec: RecordingContext): number[] {
  return rec.argLists('rotate').map(args => Number(args[0]));
}

export function ellipses(rec: RecordingContext): number[][] {
  return rec.argLists('ellipse').map(args => args.map(value => Number(value)));
}
