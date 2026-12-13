import { logWarn, type DriplElement } from '@dripl/common';
import { repairBindings } from '@dripl/common/arrow-binding';

const STORAGE_KEY = 'dripl:local-canvas';

export const LOCAL_CANVAS_STORAGE_KEYS = {
  STRUCTURED: STORAGE_KEY,
} as const;

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  zoom: number;
  panX: number;
  panY: number;
  currentStrokeColor: string;
  currentBackgroundColor: string;
  currentStrokeWidth: number;
  currentRoughness: number;
  currentStrokeStyle: 'solid' | 'dashed' | 'dotted';
  canvasBackground?: string | null;
  currentFillStyle:
    'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
  activeTool: string;
}

export interface ElementStates {
  elements: DriplElement[];
  selectedIds?: string[];
  truncated?: boolean;
  totalElements?: number;
}

export type LocalCanvasState = UserPreferences;

export interface DriplLegacyState {
  showWelcomeScreen: boolean;
  theme: 'dark' | 'light';
  currentChartType: string;
  currentItemBackgroundColor: string;
  currentItemEndArrowhead: string;
  currentItemFillStyle: string;
  currentItemFontFamily: number;
  currentItemFontSize: number;
  currentItemOpacity: number;
  currentItemRoughness: number;
  currentItemStartArrowhead: string | null;
  currentItemStrokeColor: string;
  currentItemRoundness: string;
  currentItemArrowType: string;
  currentItemStrokeStyle: string;
  currentItemStrokeWidth: number;
  currentItemTextAlign: string;
  cursorButton: string;
  editingGroupId: string | null;
  activeTool: string;
  preferredSelectionTool: string;
  penMode: boolean;
  penDetected: boolean;
  exportBackground: boolean;
  exportScale: number;
  exportEmbedScene: boolean;
  exportWithDarkMode: boolean;
  gridSize: number;
  gridStep: number;
  gridModeEnabled: boolean;
  defaultSidebarDockedPreference: boolean;
  lastPointerDownWith: string;
  name: string;
  openMenu: string | null;
  openSidebar: string | null;
  previousSelectedElementIds: Record<string, boolean>;
  scrolledOutside: boolean;
  scrollX: number;
  scrollY: number;
  selectedElementIds: Record<string, boolean>;
  selectedGroupIds: Record<string, boolean>;
  shouldCacheIgnoreZoom: boolean;
  stats: {
    open: boolean;
    panels: number;
  };
  viewBackgroundColor: string;
  zenModeEnabled: boolean;
  zoom: {
    value: number;
  };
  selectedLinearElement: string | null;
  objectsSnapModeEnabled: boolean;
  lockedMultiSelections: string[];
  bindMode: string;
}

export interface LocalStoragePayload {
  userPreferences: UserPreferences;
  elementStates: ElementStates;
  lastModified?: number;
  revision?: string;
}

type LocalCanvasRecovery = {
  elements: DriplElement[];
  selectedIds: string[];
  appState: LocalCanvasState;
  indexedRevision?: string | number | null;
  fallbackRevision?: string | null;
  pendingRevision?: string;
};

const RECOVERY_KEY = `${STORAGE_KEY}:recovery`;

const LOCAL_STORAGE_BYTE_BUDGET = 4 * 1024 * 1024;

export const saveLocalCanvasToStorage = (
  elements: DriplElement[],
  state: LocalCanvasState,
  selectedIds?: Set<string> | string[],
  checkpoint?: { expectedValue: string | null | undefined; lastModified: number; revision?: string }
) => {
  try {
    const userPreferences: UserPreferences = {
      theme: state.theme,
      zoom: state.zoom,
      panX: state.panX,
      panY: state.panY,
      currentStrokeColor: state.currentStrokeColor,
      currentBackgroundColor: state.currentBackgroundColor,
      currentStrokeWidth: state.currentStrokeWidth,
      currentRoughness: state.currentRoughness,
      currentStrokeStyle: state.currentStrokeStyle,
      currentFillStyle: state.currentFillStyle,
      activeTool: state.activeTool,
      canvasBackground: state.canvasBackground,
    };

    const payload: LocalStoragePayload = {
      userPreferences,
      elementStates: {
        elements,
        selectedIds: selectedIds ? [...selectedIds].slice(0, 5_000) : undefined,
      },
      lastModified: checkpoint?.lastModified ?? Date.now(),
      revision: checkpoint?.revision,
    };
    const serialized = JSON.stringify(payload);
    if (serialized.length > LOCAL_STORAGE_BYTE_BUDGET) {
      return {
        ok: false as const,
        error: new Error('scene_too_large_for_local_storage'),
      };
    }
    if (checkpoint && localStorage.getItem(STORAGE_KEY) !== (checkpoint.expectedValue ?? null)) {
      return {
        ok: false as const,
        conflict: true as const,
        error: new Error('local_canvas_conflict'),
      };
    }
    localStorage.setItem(STORAGE_KEY, serialized);
    return { ok: true as const, value: serialized };
  } catch (error) {
    return { ok: false as const, error };
  }
};

export function saveLocalCanvasRecovery(scene: LocalCanvasRecovery): string | undefined {
  try {
    const value = JSON.stringify(scene);
    sessionStorage.setItem(RECOVERY_KEY, value);
    return value;
  } catch {
    return undefined;
  }
}

export function loadLocalCanvasRecovery(): LocalCanvasRecovery | null {
  try {
    const value = sessionStorage.getItem(RECOVERY_KEY);
    const scene = value ? (JSON.parse(value) as LocalCanvasRecovery) : null;
    return scene &&
      Array.isArray(scene.elements) &&
      Array.isArray(scene.selectedIds) &&
      scene.appState
      ? scene
      : null;
  } catch {
    return null;
  }
}

export function clearLocalCanvasRecovery(expectedValue?: string): void {
  try {
    if (expectedValue === undefined || sessionStorage.getItem(RECOVERY_KEY) === expectedValue) {
      sessionStorage.removeItem(RECOVERY_KEY);
    }
  } catch {
    /* storage unavailable */
  }
}

export function readLocalCanvasStorageValue(): string | null | undefined {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return undefined;
  }
}

export function readLocalCanvasStorageRevision(value: string | null): string | undefined {
  try {
    const payload = value ? (JSON.parse(value) as LocalStoragePayload) : null;
    return typeof payload?.revision === 'string' ? payload.revision : undefined;
  } catch {
    return undefined;
  }
}

export const loadLocalCanvasFromStorage = (
  value?: string | null
): {
  elements: DriplElement[] | null;
  appState: LocalCanvasState | null;
  selectedIds?: string[];
  storageUnavailable?: boolean;
  elementsTruncated?: boolean;
  totalElements?: number;
  lastModified?: number;
} => {
  let structured: string | null | undefined;
  try {
    structured = value === undefined ? localStorage.getItem(STORAGE_KEY) : value;
    if (!structured) return { elements: null, appState: null };
    const payload = JSON.parse(structured) as LocalStoragePayload;
    if (!payload?.userPreferences || !payload?.elementStates) {
      if (localStorage.getItem(STORAGE_KEY) === structured) localStorage.removeItem(STORAGE_KEY);
      logWarn('Invalid local canvas payload. Clearing stored canvas.');
      return { elements: null, appState: null };
    }
    const rawElements = payload.elementStates.elements ?? null;
    const elements = Array.isArray(rawElements) ? repairBindings(rawElements) : null;
    return {
      elements,
      appState: payload.userPreferences as LocalCanvasState,
      selectedIds: payload.elementStates.selectedIds,
      lastModified: Number.isFinite(payload.lastModified) ? payload.lastModified : undefined,
      ...(payload.elementStates.truncated
        ? {
            elementsTruncated: true,
            totalElements: payload.elementStates.totalElements,
          }
        : {}),
    };
  } catch (error) {
    try {
      if (localStorage.getItem(STORAGE_KEY) === structured) localStorage.removeItem(STORAGE_KEY);
    } catch {
      return { elements: null, appState: null, storageUnavailable: true };
    }
    logWarn('Corrupt local canvas data found. Resetting local canvas.', error);
    return { elements: null, appState: null };
  }
};

export const clearLocalCanvasStorage = () => {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
};
