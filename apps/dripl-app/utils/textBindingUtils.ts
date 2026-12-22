import type { DriplElement, TextElement, LinearElement } from '@dripl/common';
import { getBounds } from '@dripl/math/geometry';
import { getDefaultFontFamily } from './fontPreferences';

const DEFAULT_FONT_SIZE = 20;

function getFontFamily(): string {
  return getDefaultFontFamily();
}

const MEASURE_CACHE_LIMIT = 1024;
const measuredWidths = new Map<string, number>();

let measureCanvas: HTMLCanvasElement | null = null;
let measureCtx: CanvasRenderingContext2D | null = null;

function measurementContext(): CanvasRenderingContext2D | null {
  if (!measureCanvas) measureCanvas = document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (ctx !== measureCtx) {
    measureCtx = ctx;
    measuredWidths.clear();
  }
  return ctx;
}

function lineHeight(fontSize: number): number {
  return Math.ceil(fontSize * 1.25);
}

function measureText(
  text: string,
  fontSize: number,
  fontFamily = getFontFamily()
): { width: number; height: number } {
  const ctx = measurementContext();
  if (!ctx) return { width: 0, height: 0 };

  const key = `${fontFamily}|${fontSize}|${text}`;
  const cached = measuredWidths.get(key);
  if (cached !== undefined) return { width: cached, height: lineHeight(fontSize) };

  ctx.font = `${fontSize}px ${fontFamily}, cursive`;
  const width = Math.ceil(ctx.measureText(text).width);

  if (measuredWidths.size >= MEASURE_CACHE_LIMIT) measuredWidths.clear();
  measuredWidths.set(key, width);
  return { width, height: lineHeight(fontSize) };
}

function wrapText(
  text: string,
  fontSize: number,
  maxWidth: number,
  fontFamily = getFontFamily()
): string[] {
  const words = text.split(' ').filter(word => word.length > 0);
  const lines: string[] = [];

  if (words.length === 0) {
    return [''];
  }

  let currentLine = words[0] as string;

  for (let i = 1; i < words.length; i++) {
    const word = words[i] as string;
    const testLine = `${currentLine} ${word}`;
    const testWidth = measureText(testLine, fontSize, fontFamily).width;

    if (testWidth <= maxWidth) {
      currentLine = testLine;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }

  lines.push(currentLine);

  return lines;
}

export function updateBoundTextPosition(
  boundElement: DriplElement,
  textElement: TextElement
): TextElement {
  const bounds = getBounds([
    { x: boundElement.x, y: boundElement.y },
    {
      x: boundElement.x + boundElement.width,
      y: boundElement.y + boundElement.height,
    },
  ]);

  const fontSize = textElement.fontSize ?? DEFAULT_FONT_SIZE;
  const originalText = textElement.originalText ?? textElement.text;
  const wrappedText = originalText
    .split('\n')
    .flatMap(line =>
      wrapText(line, fontSize, Math.max(1, bounds.width - 10), textElement.fontFamily)
    );
  const textHeight = wrappedText.length * measureText('A', fontSize, textElement.fontFamily).height;

  const x = bounds.x + Math.min(5, bounds.width / 2);
  const y = bounds.y + bounds.height / 2 - textHeight / 2;
  return {
    ...textElement,
    originalText,
    text: wrappedText.join('\n'),
    x,
    y,
    width: Math.max(1, bounds.width - 10),
    height: textHeight,
  };
}

export function createTextElement(
  text: string,
  point: { x: number; y: number },
  baseProps: Partial<TextElement> = {}
): TextElement {
  return {
    id: crypto.randomUUID(),
    type: 'text',
    text,
    originalText: text,
    fontSize: baseProps.fontSize ?? 16,
    fontFamily: baseProps.fontFamily ?? getFontFamily(),
    textAlign: baseProps.textAlign ?? 'left',
    verticalAlign: baseProps.verticalAlign ?? 'top',
    strokeColor: baseProps.strokeColor ?? '#000000',
    x: point.x,
    y: point.y,
    width: 200,
    height: 20,
    ...baseProps,
  };
}

export function updateArrowLabelPosition(
  arrow: LinearElement,
  labelElement: TextElement
): TextElement {
  const points = arrow.points as Array<{ x: number; y: number }>;
  if (!points || points.length < 2) return labelElement;

  let midX = 0;
  let midY = 0;

  if (points.length % 2 === 1) {
    const index = Math.floor(points.length / 2);
    const midPoint = points[index];
    if (midPoint) {
      midX = arrow.x + midPoint.x;
      midY = arrow.y + midPoint.y;
    }
  } else {
    const index = points.length / 2 - 1;
    const p1 = points[index];
    const p2 = points[index + 1];
    if (p1 && p2) {
      midX = arrow.x + (p1.x + p2.x) / 2;
      midY = arrow.y + (p1.y + p2.y) / 2;
    }
  }

  return {
    ...labelElement,
    x: midX - labelElement.width / 2,
    y: midY - labelElement.height / 2,
  };
}
