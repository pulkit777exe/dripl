import type { DriplElement } from '@dripl/common';

export interface ExportDimensions {
  width?: number;
  height?: number;
}

export function parseExportDimensions(
  useCustomSize: boolean,
  customWidth: string,
  customHeight: string
): ExportDimensions {
  if (!useCustomSize || !customWidth || !customHeight) {
    return { width: undefined, height: undefined };
  }
  return {
    width: parseInt(customWidth, 10),
    height: parseInt(customHeight, 10),
  };
}

export function resolveExportScope(
  elements: DriplElement[],
  selectedIds: ReadonlySet<string>,
  selectionOnly: boolean
): DriplElement[] {
  if (selectionOnly && selectedIds.size > 0) {
    return elements.filter(el => selectedIds.has(el.id));
  }
  return elements;
}

export interface RasterExportOptions {
  scale: number;
  background: string;
  padding: number;
  theme: 'light' | 'dark';
  customWidth?: number;
  customHeight?: number;
}
export interface DocumentExportOptions extends RasterExportOptions {
  scale: number;
  appState?: Record<string, unknown>;
}

export function buildRasterExportOptions(
  dims: ExportDimensions,
  background = '#ffffff',
  theme: 'light' | 'dark' = 'light'
): RasterExportOptions {
  return {
    scale: 2,
    background,
    padding: 16,
    theme,
    ...(dims.width && dims.height ? { customWidth: dims.width, customHeight: dims.height } : {}),
  };
}

export function buildDocumentExportOptions(
  scale: number,
  dims: ExportDimensions,
  appState?: Record<string, unknown>,
  background = '#ffffff',
  theme: 'light' | 'dark' = 'light'
): DocumentExportOptions {
  return {
    scale: dims.width ? dims.width / 1920 : scale,
    background,
    padding: 16,
    theme,
    ...(dims.width && dims.height ? { customWidth: dims.width, customHeight: dims.height } : {}),
    appState,
  };
}

const EXTENSIONS: Record<string, string> = {
  png: 'png',
  svg: 'svg',
  json: 'json',
  dripl: 'dripl',
  csv: 'csv',
  pdf: 'pdf',
};

export function exportFileName(format: string, now: number = Date.now()): string {
  return `canvas-${now}.${EXTENSIONS[format] ?? format}`;
}
