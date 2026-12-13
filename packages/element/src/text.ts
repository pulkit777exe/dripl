export const HANDWRITING_FONT_FALLBACK = '"Caveat", cursive';

export function canvasFontFamily(family: unknown): string {
  return typeof family === 'string' && family ? family : HANDWRITING_FONT_FALLBACK;
}

export function canvasFont(size: number, family: unknown): string {
  return `${size}px ${canvasFontFamily(family)}`;
}
