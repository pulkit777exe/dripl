import type { DriplElement } from '@dripl/common';
import type { LocalCanvasState } from '@/utils/localCanvasStorage';

export type FileInitialData = {
  elements: DriplElement[];
  appState: Partial<LocalCanvasState> | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The file API returns the element array and viewport as sibling fields.
 * Older responses and existing fixtures may carry an envelope instead.
 */
export function readFileScene(content: unknown, appState?: unknown) {
  const record = isRecord(content) ? content : null;
  const elements = Array.isArray(content) ? content : record?.elements;
  const preferences = appState === undefined ? record?.appState : appState;
  return {
    elements: Array.isArray(elements) ? (elements as DriplElement[]) : null,
    appState: isRecord(preferences) ? (preferences as Partial<LocalCanvasState>) : null,
  };
}

/** Compare the stored scene before the editor fills missing element defaults. */
export function storedFileSnapshot({ elements, appState }: FileInitialData): string {
  return JSON.stringify({
    elements,
    appState: {
      zoom: 1,
      panX: 0,
      panY: 0,
      ...appState,
    },
  });
}
