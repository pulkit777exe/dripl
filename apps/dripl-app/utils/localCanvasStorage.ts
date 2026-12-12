import { logWarn, type DriplElement } from '@dripl/common';
import { repairBindings } from '@dripl/common/arrow-binding';

const STORAGE_KEY = 'dripl:local-canvas';

export const LOCAL_CANVAS_STORAGE_KEYS = {
  STRUCTURED: STORAGE_KEY,
} as const;

/** User preferences (theme, tool, stroke options, viewport). */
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
  /** Scene background override; absent/null follows the theme default. */
  canvasBackground?: string | null;
  currentFillStyle:
    'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
  activeTool: string;
}

/** Element state (canvas elements and optional selection for restore). */
export interface ElementStates {
  elements: DriplElement[];
  selectedIds?: string[];
  /**
   * True when `elements` holds only part of the scene because the payload did
   * not fit in localStorage. Callers must not treat a truncated payload as a
   * complete save.
   */
  truncated?: boolean;
  /** How many elements the scene actually had, when `truncated` is true. */
  totalElements?: number;
}

export type LocalCanvasState = UserPreferences;

// Interface to match Dripl legacy state format for compatibility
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

/**
 * Size budget for the localStorage copy, in serialized characters.
 *
 * localStorage is the fallback used when IndexedDB is unavailable, and its real
 * limit is a byte quota (commonly ~5 MB), not an element count. Budgeting by
 * size lets scenes well beyond the old 5,000-element cap survive in this path.
 * Character count is a close proxy for UTF-8 bytes, not an exact one.
 */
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
    // localStorage writes are all-or-nothing. Keep the previous complete save
    // when this scene exceeds the budget or the browser quota.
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
    // Recovery is best-effort when storage is disabled.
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
    // No element-count truncation on load: the stored copy is already whatever
    // fit in the budget, and `truncated` records whether that was everything.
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
    // localStorage unavailable (private browsing, etc.)
  }
};
