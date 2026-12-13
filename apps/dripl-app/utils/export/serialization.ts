import { v4 as uuidv4 } from 'uuid';
import type { DriplElement } from '@dripl/common';
import { exportToPng } from './raster';
import { exportToSvg } from './vector';
import { exportToDripl, parseDriplDocument, MAX_IMPORT_ELEMENTS } from './native';
import { exportToCsv } from './csv';
import { remapElementReferences } from './normalize';

export { MAX_IMPORT_ELEMENTS };

export function exportToJson(elements: DriplElement[]): Blob {
  return new Blob([JSON.stringify(elements, null, 2)], {
    type: 'application/json',
  });
}

export function exportCanvas(
  format: 'png' | 'svg' | 'json' | 'dripl' | 'csv',
  elements: DriplElement[],
  options?: {
    scale?: number;
    background?: string;
    padding?: number;
    customWidth?: number;
    customHeight?: number;
    appState?: Record<string, unknown>;
    theme?: 'light' | 'dark';
  }
): Promise<Blob> | Blob {
  switch (format) {
    case 'png':
      return exportToPng(elements, options);
    case 'svg':
      return exportToSvg(elements, options);
    case 'dripl':
      return exportToDripl(elements, options?.appState);
    case 'json':
      return exportToJson(elements);
    case 'csv':
      return exportToCsv(elements);
    default: {
      const unhandled: string = format;
      throw new Error(
        `Unsupported export format: "${unhandled}". ` +
          'exportCanvas serialises png, svg, json, dripl and csv; any other format ' +
          '(pdf, for one) has to be built by the caller.'
      );
    }
  }
}

export interface ImportResult {
  elements: DriplElement[];
  dropped: number;
  partial: boolean;
}

export function importFromJson(
  raw: string,
  currentElements: DriplElement[],
  mode: 'merge' | 'replace' = 'merge'
): ImportResult {
  const document = parseDriplDocument(raw);

  if (mode === 'replace') {
    if (document.partial) {
      throw new Error(
        `This file is not a complete Dripl scene: ${document.dropped} of its elements could not be read. ` +
          'Import it as a merge to keep the parts that are readable.'
      );
    }
    return { elements: document.elements, dropped: document.dropped, partial: false };
  }

  const ids = new Map(document.elements.map(element => [element.id, uuidv4()]));
  const groups = new Map(ids);
  for (const element of document.elements) {
    if (element.type === 'frame')
      groups.set(`frame-${element.id}`, `frame-${ids.get(element.id)!}`);
  }
  const updated = Date.now();
  const fullyRemapped = document.elements.map(element =>
    remapElementReferences({ ...element, id: ids.get(element.id)!, updated }, ids, { groups })
  );
  if (currentElements.length + fullyRemapped.length > MAX_IMPORT_ELEMENTS) {
    throw new Error('Merged scene would exceed the supported element limit');
  }
  return {
    elements: [...currentElements, ...fullyRemapped],
    dropped: document.dropped,
    partial: document.partial,
  };
}
