import { normalizeLegacyArrowBindings, repairBindings } from '@dripl/common/arrow-binding';
import { CanvasContentSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { isJsonRecord, normalizeImportedElement } from './normalize';

export const DRIPL_SCENE_TYPE = 'dripl-scene';
export const DRIPL_SCENE_VERSION = 1;

export const MAX_IMPORT_ELEMENTS = MAX_SCENE_ELEMENTS;

export const MAX_IMPORT_BYTES = 5_000_000;

export interface DriplSceneDocument {
  version: typeof DRIPL_SCENE_VERSION;
  type: typeof DRIPL_SCENE_TYPE;
  exportedAt: number;
  elements: DriplElement[];
  appState: Record<string, unknown>;
}

export function buildDriplSceneDocument(
  elements: readonly DriplElement[],
  appState: Record<string, unknown> = {},
  exportedAt: number = Date.now()
): DriplSceneDocument {
  return {
    version: DRIPL_SCENE_VERSION,
    type: DRIPL_SCENE_TYPE,
    exportedAt,
    elements: [...elements],
    appState: { ...appState },
  };
}

export function exportToDripl(
  elements: readonly DriplElement[],
  appState: Record<string, unknown> = {},
  exportedAt?: number
): Blob {
  const document = buildDriplSceneDocument(elements, appState, exportedAt);
  return new Blob([JSON.stringify(document, null, 2)], {
    type: 'application/json',
  });
}

export interface ParsedDriplDocument {
  appState: unknown;
  elements: DriplElement[];
  partial: boolean;
  dropped: number;
}

export function parseDriplDocument(raw: string): ParsedDriplDocument {
  if (new TextEncoder().encode(raw).byteLength > MAX_IMPORT_BYTES) {
    throw new Error('Scene file is too large');
  }

  const parsed: unknown = JSON.parse(raw);
  const sourceElements = Array.isArray(parsed)
    ? parsed
    : isJsonRecord(parsed) && Array.isArray(parsed.elements)
      ? parsed.elements
      : null;
  if (sourceElements === null) throw new Error('Invalid .dripl file format');

  const appState = isJsonRecord(parsed) ? parsed.appState : undefined;
  const capped = sourceElements.slice(0, MAX_IMPORT_ELEMENTS).map(normalizeLegacyArrowBindings);
  const droppedByCap = sourceElements.length - capped.length;

  const strict = CanvasContentSchema.safeParse(capped);
  if (strict.success) {
    return {
      appState,
      elements: repairBindings(strict.data as DriplElement[]),
      partial: false,
      dropped: droppedByCap,
    };
  }

  const files = isJsonRecord(parsed) && isJsonRecord(parsed.files) ? parsed.files : {};
  const seenIds = new Set<string>();
  const salvaged: DriplElement[] = [];
  for (const candidate of capped) {
    const element = normalizeImportedElement(candidate, files);
    if (!element || seenIds.has(element.id)) continue;
    seenIds.add(element.id);
    salvaged.push(element);
  }

  if (salvaged.length === 0) {
    throw new Error('No valid elements found in the selected file');
  }

  return {
    appState,
    elements: salvaged,
    partial: true,
    dropped: capped.length - salvaged.length + droppedByCap,
  };
}
