import type { DriplElement, ArrowStyle } from '@dripl/common';
import type { RemoteUser, RemoteCursor, Theme, ActiveTool, DrawingLifecycle } from './helpers';
import type { ElementStyleSnapshot } from '@/lib/canvas/style-transfer';

export type FillStyle =
  'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
export type StrokeStyle = 'solid' | 'dashed' | 'dotted';

export interface HistoryState {
  past: DriplElement[][];
  future: DriplElement[][];
}

export interface CanvasSlice {
  elements: DriplElement[];
  elementsById: ReadonlyMap<string, DriplElement>;
  selectedIds: Set<string>;
  activeTool: ActiveTool;
  toolLocked: boolean;
  zoom: number;
  panX: number;
  panY: number;
  gridEnabled: boolean;
  gridSize: number;
  /** Scene background override; null follows the theme default. */
  canvasBackground: string | null;
  marqueeSelectionMode: 'intersecting' | 'contained';
  currentStrokeColor: string;
  currentBackgroundColor: string;
  currentStrokeWidth: number;
  currentRoughness: number;
  currentStrokeStyle: StrokeStyle;
  currentFillStyle: FillStyle;
  currentArrowStyle: ArrowStyle;
  drawingLifecycle: DrawingLifecycle;
  draftElement: DriplElement | null;
  isEditingElementId: string | null;
  clipboard: DriplElement[];
  shouldCacheIgnoreZoom: boolean;
  pendingEmbed: { url: string; title?: string } | null;
  spatialVersion: number;
  /** IDs changed by the most recent transient batch, if the version matches. */
  spatialChangedIds: string[];
  spatialChangedIdsVersion: number;

  // Drawing state (moved from RoughCanvas local state)
  isDrawing: boolean;
  marqueeSelection: {
    start: { x: number; y: number };
    end: { x: number; y: number };
    active: boolean;
  } | null;
  eraserPath: Array<{ x: number; y: number }>;
  cursorPosition: { x: number; y: number } | null;

  setElements: (elements: DriplElement[], options?: { skipHistory?: boolean; preserveRemoteHistory?: boolean }) => void;
  addElement: (element: DriplElement) => void;
  addElements: (elements: DriplElement[]) => void;
  updateElement: (id: string, updates: Partial<DriplElement>) => void;
  updateElementTransient: (id: string, updates: Partial<DriplElement>) => void;
  updateElementsTransient: (updates: ReadonlyMap<string, Partial<DriplElement>>) => void;
  deleteElements: (ids: string[], options?: { skipHistory?: boolean }) => void;
  /** Bulk move with one history entry; locked elements and bindings follow the drag rules. */
  translateElements: (ids: string[], dx: number, dy: number) => void;
  /** Bulk style apply (paste styles) with one history entry; locked elements keep their style. */
  applyStyleToElements: (ids: string[], style: ElementStyleSnapshot) => void;
  bringForward: (ids: string[]) => void;
  sendBackward: (ids: string[]) => void;
  bringToFront: (ids: string[]) => void;
  sendToBack: (ids: string[]) => void;
  alignElements: (mode: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  distributeElements: (axis: 'horizontal' | 'vertical') => void;
  groupElements: (ids: string[]) => void;
  ungroupElements: (ids: string[]) => void;
  setSelectedIds: (ids: Set<string>) => void;
  selectElement: (id: string, addToSelection?: boolean) => void;
  clearSelection: () => void;
  setActiveTool: (tool: ActiveTool) => void;
  setToolLocked: (locked: boolean) => void;
  setCurrentStrokeColor: (color: string) => void;
  setCurrentBackgroundColor: (color: string) => void;
  setCurrentStrokeWidth: (width: number) => void;
  setCurrentRoughness: (roughness: number) => void;
  setCurrentStrokeStyle: (style: StrokeStyle) => void;
  setCurrentFillStyle: (style: FillStyle) => void;
  setCurrentArrowStyle: (style: ArrowStyle) => void;
  setDraftElement: (element: DriplElement | null) => void;
  updateDraftElement: (updates: Partial<DriplElement>) => void;
  commitDraft: () => DriplElement | null;
  setDrawingLifecycle: (lifecycle: DrawingLifecycle) => void;
  setEditingElementId: (id: string | null) => void;
  setZoom: (zoom: number) => void;
  setPan: (panX: number, panY: number) => void;
  setViewport: (zoom: number, panX: number, panY: number) => void;
  setShouldCacheIgnoreZoom: (ignore: boolean) => void;
  setPendingEmbed: (url: string, title?: string) => void;
  clearPendingEmbed: () => void;
  setGridEnabled: (enabled: boolean) => void;
  setGridSize: (size: number) => void;
  setCanvasBackground: (background: string | null) => void;
  setMarqueeSelectionMode: (mode: 'intersecting' | 'contained') => void;
  setClipboard: (elements: DriplElement[]) => void;
  clearClipboard: () => void;

  // Drawing state setters
  setIsDrawing: (isDrawing: boolean) => void;
  setMarqueeSelection: (
    selection: {
      start: { x: number; y: number };
      end: { x: number; y: number };
      active: boolean;
    } | null
  ) => void;
  setEraserPath: (
    path:
      | Array<{ x: number; y: number }>
      | ((prev: Array<{ x: number; y: number }>) => Array<{ x: number; y: number }>)
  ) => void;
  setCursorPosition: (position: { x: number; y: number } | null) => void;

  // Helper functions (moved from RoughCanvas)
  expandSelectionWithGroups: (ids: Set<string>, sceneElements: DriplElement[]) => Set<string>;
  getSelectionBounds: (
    selected: Set<string>,
    sceneElements: DriplElement[]
  ) => { minX: number; minY: number; maxX: number; maxY: number } | null;
  collectCascadeDeleteIds: (seedIds: Iterable<string>) => string[];
}

export interface HistorySlice {
  past: DriplElement[][];
  future: DriplElement[][];
  undo: () => void;
  redo: () => void;
  pushHistory: () => void;
  clearHistory: () => void;
}

export interface CollabSlice {
  roomId: string | null;
  roomSlug: string | null;
  isConnected: boolean;
  shouldLeaveRoom: boolean;
  readOnly: boolean;
  userId: string | null;
  remoteUsers: Map<string, RemoteUser>;
  remoteCursors: Map<string, RemoteCursor>;
  elementLocks: Map<string, string>;

  setRoomId: (roomId: string | null) => void;
  setRoomSlug: (roomSlug: string | null) => void;
  setIsConnected: (isConnected: boolean) => void;
  setShouldLeaveRoom: (should: boolean) => void;
  setReadOnly: (readOnly: boolean) => void;
  setUserId: (userId: string | null) => void;
  setRemoteUsers: (users: Map<string, RemoteUser>) => void;
  addRemoteUser: (user: Omit<RemoteUser, 'lastSeenAt'>) => void;
  removeRemoteUser: (userId: string) => void;
  updateRemoteCursor: (userId: string, cursor: Omit<RemoteCursor, 'updatedAt'>) => void;
  removeRemoteCursor: (userId: string) => void;
  clearRemoteCursors: () => void;
  setElementLock: (elementId: string, userId: string) => void;
  releaseElementLock: (elementId: string) => void;
  clearElementLocks: () => void;
}

export interface UiSlice {
  theme: Theme;
  fileId: string | null;
  fileName: string;
  isSaving: boolean;
  lastSaved: number | null;
  aiGenerating: boolean;

  // UI state (moved from RoughCanvas local state)
  isDragging: boolean;
  isPanning: boolean;
  isResizing: boolean;
  isRotating: boolean;
  textInput: CanvasTextInput | null;

  setTheme: (theme: Theme) => void;
  setFileMetadata: (fileId: string | null, fileName: string) => void;
  markSaving: (isSaving: boolean) => void;
  markSaved: () => void;
  setAiGenerating: (aiGenerating: boolean) => void;

  // UI state setters
  setIsDragging: (isDragging: boolean) => void;
  setIsPanning: (isPanning: boolean) => void;
  setIsResizing: (isResizing: boolean) => void;
  setIsRotating: (isRotating: boolean) => void;
  setTextInput: (textInput: CanvasTextInput | null) => void;
}

export interface CanvasTextInput {
  x: number;
  y: number;
  id: string;
  existingElementId?: string;
  value: string;
}

export type CanvasStoreState = CanvasSlice & HistorySlice & CollabSlice & UiSlice;
