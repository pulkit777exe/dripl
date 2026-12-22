import { snapSelection, type SnapGuide } from '@/lib/canvas/object-snap';
import type { DriplElement, LinearElement } from '@dripl/common';
import { logError } from '@dripl/common';
import { isPointNearElement } from '@dripl/math/intersection';
import { resizeSingleElement } from '@dripl/element/resizeElements';
import type { ActiveTool } from '@/lib/store';
import { canTransformElement, groupAncestry, selectionInGroup } from '@/lib/store/selection';
import { fieldsEqual, freshnessFields, pickElementFields } from '@/lib/canvas/element-fields';
import type { ToolType } from '@/hooks/useDrawingTools';
import type { ToolStartOptions, ToolUpdateOptions } from '@/lib/draw/tool-state';
import type { ResizeHandle } from '@/components/canvas/SelectionOverlay';
import {
  buildBoundArrowsByShape,
  resolveGestureUpdates,
} from '@/lib/canvas/arrow-binding-coordinator';
import {
  groupResizeMapping,
  groupRotateMapping,
  normalizeRotationDelta,
  unionFrame,
} from '@/lib/canvas/group-transform';
import { computeRotationAngle } from '@/lib/canvas/rotation';
import {
  computeBoxResize,
  dragLinearPoint,
  insertLinearMidpoint,
  shouldPushHistory,
} from '@/lib/canvas/resize-geometry';
import { isSafeHttpUrl } from '@/utils/export/normalize';
import { internalElementId, navigateToElement } from '@/lib/canvas/link';
import { handleDoubleClick } from '@/lib/canvas/double-click';
import {
  finalizeDragGesture,
  finalizeResizeGesture,
  finalizeRotateGesture,
} from '@/lib/canvas/gesture-teardown';
import { matchMarqueeElements, normalizeMarquee, type MarqueeMode } from '@/lib/canvas/marquee';
import { dropImageFiles } from '@/lib/canvas/image-drop';
import { pinchDistance, pinchMidpoint, pinchZoomTransform } from '@/lib/canvas/pinch';
import {
  getFrameMembershipUpdates,
  isPointVisibleInParentFrame,
} from '@/lib/canvas/frame-membership';
import {
  detectArrowDrawingBindingHover,
  resolveEndpointDragBinding,
  resolveGestureBindingUpdates,
} from '@/lib/canvas/arrow-binding-coordinator';

export const CLICK_DRAG_THRESHOLD_PX = 4;

export function clickDragThresholdWorld(zoom: number): number {
  return CLICK_DRAG_THRESHOLD_PX / Math.max(zoom, 0.1);
}

export interface InteractionState {
  panning: boolean;
  panStartClient: { x: number; y: number } | null;
  isSpacePressed: boolean;
  dragStartCanvasPos: { x: number; y: number } | null;
  dragInitialElements: Map<string, DriplElement> | null;
  dragging: boolean;
  pendingDrag: {
    startPos: { x: number; y: number };
    snapshot: Map<string, DriplElement>;
    duplicate?: boolean;
    clickSelection?: Set<string>;
    altClickSelection?: Set<string>;
  } | null;
  pendingMarqueeStart: { x: number; y: number } | null;
  historyPushed: boolean;
  resizing: boolean;
  resizeHandle: string | null;
  resizeStartCanvasPos: { x: number; y: number } | null;
  resizeInitialEl: DriplElement | null;
  resizeInitialEls: Map<string, DriplElement> | null;
  resizeGroupFrame: { x: number; y: number; width: number; height: number } | null;
  rotating: boolean;
  rotateInitialEl: DriplElement | null;
  rotateInitialEls: Map<string, DriplElement> | null;
  rotateCenter: { x: number; y: number } | null;
  rotateStartAngle: number;
  touchPointers: Map<number, { x: number; y: number }>;
  pinchStartDistance: number;
  pinchStartMid: { x: number; y: number } | null;
  pinchStartZoom: number;
  pinchStartPan: { x: number; y: number };
  boundArrowsByShape: Map<string, Set<string>>;
  bindingIndexReady: boolean;
}

export function createInteractionState(): InteractionState {
  return {
    panning: false,
    panStartClient: null,
    isSpacePressed: false,
    dragStartCanvasPos: null,
    dragInitialElements: null,
    dragging: false,
    pendingDrag: null,
    pendingMarqueeStart: null,
    historyPushed: false,
    resizing: false,
    resizeHandle: null,
    resizeStartCanvasPos: null,
    resizeInitialEl: null,
    resizeInitialEls: null,
    resizeGroupFrame: null,
    rotating: false,
    rotateInitialEl: null,
    rotateInitialEls: null,
    rotateCenter: null,
    rotateStartAngle: 0,
    touchPointers: new Map(),
    pinchStartDistance: 0,
    pinchStartMid: null,
    pinchStartZoom: 1,
    pinchStartPan: { x: 0, y: 0 },
    boundArrowsByShape: new Map(),
    bindingIndexReady: false,
  };
}

export interface CanvasInteractionViewState {
  hoveredBindingId: string | null;
  startPointBindingId: string | null;
  snapGuides?: SnapGuide[];
  eraserCandidates?: string[];
}

export interface CanvasInteractionHandlers {
  handlePointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  handlePointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  handlePointerUp: (e?: React.PointerEvent) => void;
  handlePointerCancel: (e: React.PointerEvent) => void;
  handleDragOver: (e: React.DragEvent) => void;
  handleDrop: (e: React.DragEvent) => Promise<void>;
}

export interface CanvasInteractionSnapshot {
  elements: readonly DriplElement[];
  elementsById: ReadonlyMap<string, DriplElement>;
  selectedIds: ReadonlySet<string>;
  activeTool: ActiveTool;
  isDrawing: boolean;
  zoom: number;
  panX: number;
  panY: number;
  marqueeSelection: {
    start: { x: number; y: number };
    end: { x: number; y: number };
    active: boolean;
  } | null;
  marqueeSelectionMode: MarqueeMode;
  elementLocks: ReadonlyMap<string, string>;
  userId: string | null;
  gridEnabled: boolean;
  objectSnap?: boolean;
  penMode?: boolean;
  gridSize: number;
  isEditingElementId: string | null;
  draftElement: DriplElement | null;
  currentStrokeColor: string;
  currentBackgroundColor: string;
  currentStrokeWidth: number;
  currentRoughness: number;
  currentStrokeStyle: 'solid' | 'dashed' | 'dotted';
  currentFillStyle:
    'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
  currentArrowStyle?: 'straight' | 'curved' | 'elbow';
}

export interface CanvasInteractionStorePort {
  getSnapshot(): CanvasInteractionSnapshot;
  setSelectedIds(ids: Set<string>): void;
  clearSelection(): void;
  setIsDragging(active: boolean): void;
  setIsPanning(active: boolean): void;
  setIsResizing(active: boolean): void;
  setIsRotating(active: boolean): void;
  setIsDrawing(active: boolean): void;
  setTextInput(
    state: {
      x: number;
      y: number;
      id: string;
      value?: string;
      existingElementId?: string;
      containerId?: string;
    } | null
  ): void;
  setCursorPosition(pos: { x: number; y: number } | null): void;
  setMarqueeSelection(
    selection: {
      start: { x: number; y: number };
      end: { x: number; y: number };
      active: boolean;
    } | null
  ): void;
  setEraserPath(
    path:
      | Array<{ x: number; y: number }>
      | ((prev: Array<{ x: number; y: number }>) => Array<{ x: number; y: number }>)
  ): void;
  setPan(x: number, y: number): void;
  setViewport(zoom: number, panX: number, panY: number): void;
  setActiveTool(tool: ActiveTool): void;
  setEditingElementId(id: string | null): void;
  expandSelectionWithGroups(ids: Set<string>, elements: readonly DriplElement[]): Set<string>;
  getSelectionBounds(
    selectedIds: ReadonlySet<string>,
    elements: readonly DriplElement[]
  ): { minX: number; minY: number; maxX: number; maxY: number } | null;
  collectCascadeDeleteIds(ids: Iterable<string>): string[];
  deleteElements(ids: string[], options?: { skipHistory?: boolean }): void;
  pushHistory(): void;
  duplicateForDrag?(
    elements: DriplElement[]
  ): { copies: DriplElement[]; finish: (cancel: boolean) => void } | null;
  pushGestureHistory?(): (cancel: boolean) => void;
  restoreErased?(elements: ReadonlyMap<string, DriplElement>): void;
  clearPendingEmbed(): void;
}

export interface CanvasInteractionDrawingPort {
  startDrawing(
    point: { x: number; y: number },
    tool: ToolType,
    options: ToolStartOptions,
    baseProps: {
      strokeColor: string;
      backgroundColor: string;
      strokeWidth: number;
      opacity: number;
      roughness: number;
      strokeStyle: 'solid' | 'dashed' | 'dotted';
      fillStyle: 'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
      arrowStyle?: 'straight' | 'curved' | 'elbow';
    },
    elements?: DriplElement[]
  ): void;
  updateDrawing(
    point: { x: number; y: number },
    options: ToolUpdateOptions,
    elements: DriplElement[]
  ): void;
  finishDrawing(): DriplElement | null;
  cancelDrawing(): void;
}

export interface CanvasInteractionCollabPort {
  broadcastCursor(x: number, y: number): void;
  lockElementsForGesture(ids: Iterable<string>): void;
  unlockElement(id: string): void;
  unlockGestureElements(): void;
}

export interface CanvasInteractionAssetPort {
  uploadImage(file: File): Promise<string>;
  loadImageDims(
    src: string,
    maxSize?: number
  ): Promise<{ displayWidth: number; displayHeight: number }>;
  makeId(): string;
}

export interface CanvasInteractionEnvPort {
  now(): number;
  requestFrame(cb: FrameRequestCallback): number;
  cancelFrame(id: number): void;
  hasAnimationFrame(): boolean;
  dispatchEvent(event: Event): void;
  reportImageError?(): void;
}

export interface CanvasInteractionHitTestPort {
  getElementAtPosition(x: number, y: number): DriplElement | null | undefined;
  getElementsAtPosition(x: number, y: number): DriplElement[];
  spatialIndex: {
    tree: {
      search: (bbox: {
        minX: number;
        minY: number;
        maxX: number;
        maxY: number;
      }) => Array<{ id: string }>;
    };
    byId: Map<string, DriplElement>;
  };
}

export interface CanvasInteractionControllerDeps {
  readOnly: boolean;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  getCanvasCoordinates: (e: React.MouseEvent | React.PointerEvent | React.DragEvent) => {
    x: number;
    y: number;
  };
  snapPointToGrid: (point: { x: number; y: number }) => { x: number; y: number };
  store: CanvasInteractionStorePort;
  drawing: CanvasInteractionDrawingPort;
  collab: CanvasInteractionCollabPort;
  assets: CanvasInteractionAssetPort;
  env: CanvasInteractionEnvPort;
  hitTest: CanvasInteractionHitTestPort;
  addElement: (element: DriplElement) => void;
  updateElementTransient: (id: string, element: DriplElement) => void;
  updateElementsTransient: (updates: ReadonlyMap<string, Partial<DriplElement>>) => void;
  updateElement: (id: string, updates: Partial<DriplElement>) => void;
  maybeRevertToSelectTool: (tool: ActiveTool) => void;
  applyFrameGrouping: (frameElement: DriplElement) => void;
}

export interface CanvasInteractionController {
  readonly handlers: CanvasInteractionHandlers;
  handleDoubleClick(e: React.MouseEvent<HTMLCanvasElement>): void;
  finishLinearPath(): boolean;
  removeLinearVertex(): boolean;
  getViewState(): CanvasInteractionViewState;
  subscribeViewState(listener: () => void): () => void;
  cancelActiveGesture(): boolean;
  setSpacePressed(pressed: boolean): void;
  beginResize(handle: ResizeHandle, e: React.PointerEvent): void;
  beginRotate(e: React.PointerEvent): void;
  dispose(): void;
  readonly state: InteractionState;
  readonly interactionRef: { current: InteractionState };
  readonly eraserHitIdsRef: { current: Set<string> };
  readonly lastToolBeforeSpaceRef: { current: string | null };
}

export class CanvasInteractionControllerImpl implements CanvasInteractionController {
  readonly state: InteractionState = createInteractionState();
  readonly interactionRef: { current: InteractionState };
  readonly eraserHitIdsRef = { current: new Set<string>() };
  readonly lastToolBeforeSpaceRef = { current: null as string | null };

  private hoveredBindingId: string | null = null;
  private startPointBindingId: string | null = null;
  private snapGuides: SnapGuide[] = [];
  private viewListeners = new Set<() => void>();
  private viewState: CanvasInteractionViewState = {
    hoveredBindingId: null,
    startPointBindingId: null,
  };

  private eraserPending: Array<{ x: number; y: number; restore?: boolean }> = [];
  private lastEraserPoint: { x: number; y: number } | null = null;
  private eraserFlushId: number | null = null;
  private linearStart: { x: number; y: number } | null = null;
  private linearVertices: Array<{ x: number; y: number }> = [];
  private linearTool: 'line' | 'arrow' | null = null;
  private finishGestureHistory: ((cancel: boolean) => void) | null = null;
  private dragSources: Set<string> | null = null;
  private gestureFields = new Map<string, Map<string, { before: unknown; after: unknown }>>();

  private captureHistory() {
    if (this.deps.store.pushGestureHistory) {
      this.finishGestureHistory = this.deps.store.pushGestureHistory();
    } else {
      this.deps.store.pushHistory();
    }
  }

  private applyGestureUpdates(updates: ReadonlyMap<string, Partial<DriplElement>>) {
    const { elementsById } = this.deps.store.getSnapshot();
    const patches = new Map<string, Partial<DriplElement>>();
    for (const [id, update] of updates) {
      const live = elementsById.get(id);
      if (!live) continue;
      const touched =
        this.gestureFields.get(id) ?? new Map<string, { before: unknown; after: unknown }>();
      const patch: Partial<DriplElement> = {};
      for (const [key, value] of Object.entries(update)) {
        if (key === 'id' || freshnessFields.has(key) || fieldsEqual(live[key], value)) continue;
        const previous = touched.get(key);
        // A peer may have changed the field since our last pointer event. If
        // the gesture writes it again, cancellation should restore that edit.
        const before =
          previous && fieldsEqual(live[key], previous.after) ? previous.before : live[key];
        touched.set(key, { before, after: value });
        patch[key] = value;
      }
      if (Object.keys(patch).length > 0) {
        this.gestureFields.set(id, touched);
        patches.set(id, patch);
      }
    }
    if (patches.size > 0) this.deps.updateElementsTransient(patches);
  }

  private restoreGestureUpdates() {
    const { elementsById } = this.deps.store.getSnapshot();
    const restore = new Map<string, Partial<DriplElement>>();
    for (const [id, fields] of this.gestureFields) {
      const live = elementsById.get(id);
      if (!live) continue;
      const patch: Partial<DriplElement> = {};
      for (const [key, { before, after }] of fields) {
        if (fieldsEqual(live[key], after)) patch[key] = before;
      }
      if (Object.keys(patch).length > 0) restore.set(id, patch);
    }
    if (restore.size > 0) this.deps.updateElementsTransient(restore);
  }

  private clearGestureChanges(cancel = false) {
    this.dragSources = null;
    this.gestureFields.clear();
    this.finishGestureHistory?.(cancel);
    this.finishGestureHistory = null;
  }
  private disposed = false;
  private lifecycleVersion = 0;
  private touchNavigation = false;
  private editingGroup: string | null = null;
  private activePenId: number | null = null;

  readonly handlers: CanvasInteractionHandlers;

  constructor(private deps: CanvasInteractionControllerDeps) {
    this.interactionRef = { current: this.state };
    this.handlers = {
      handlePointerDown: this.handlePointerDown,
      handlePointerMove: this.handlePointerMove,
      handlePointerUp: this.handlePointerUp,
      handlePointerCancel: this.handlePointerCancel,
      handleDragOver: this.handleDragOver,
      handleDrop: this.handleDrop,
    };
  }

  updateDeps(deps: CanvasInteractionControllerDeps): void {
    this.deps = deps;
  }

  getViewState(): CanvasInteractionViewState {
    return this.viewState;
  }

  subscribeViewState(listener: () => void): () => void {
    this.viewListeners.add(listener);
    return () => {
      this.viewListeners.delete(listener);
    };
  }

  private emitViewState(): void {
    const next: CanvasInteractionViewState = {
      hoveredBindingId: this.hoveredBindingId,
      startPointBindingId: this.startPointBindingId,
      snapGuides: this.snapGuides,
      eraserCandidates: [...this.eraserHitIdsRef.current],
    };
    if (
      next.hoveredBindingId === this.viewState.hoveredBindingId &&
      next.startPointBindingId === this.viewState.startPointBindingId &&
      next.snapGuides === this.viewState.snapGuides &&
      JSON.stringify(next.eraserCandidates) === JSON.stringify(this.viewState.eraserCandidates)
    ) {
      return;
    }
    this.viewState = next;
    for (const listener of this.viewListeners) listener();
  }

  private updateHoveredBindingId = (id: string | null): void => {
    this.hoveredBindingId = id;
    this.emitViewState();
  };

  private updateStartPointBindingId = (id: string | null): void => {
    this.startPointBindingId = id;
    this.emitViewState();
  };

  setSpacePressed(pressed: boolean): void {
    this.state.isSpacePressed = pressed;
  }

  private toContainerPoint(client: { x: number; y: number }): { x: number; y: number } {
    const rect = this.deps.containerRef?.current?.getBoundingClientRect();
    if (!rect) return { x: client.x, y: client.y };
    return { x: client.x - rect.left, y: client.y - rect.top };
  }

  private panToClient(point: { x: number; y: number }): void {
    const previous = this.state.panStartClient;
    if (!previous) return;
    const { panX, panY } = this.deps.store.getSnapshot();
    this.deps.store.setPan(panX + point.x - previous.x, panY + point.y - previous.y);
    this.state.panStartClient = point;
  }

  private rebaseTouchNavigation(): void {
    const { touchPointers } = this.state;
    const [first, second] = touchPointers.values();
    this.state.panStartClient = touchPointers.size === 1 ? (first ?? null) : null;
    this.state.pinchStartDistance = 0;
    this.state.pinchStartMid = null;

    if (touchPointers.size === 2 && first && second) {
      const { zoom, panX, panY } = this.deps.store.getSnapshot();
      this.state.pinchStartDistance = pinchDistance(first, second);
      this.state.pinchStartMid = this.toContainerPoint(pinchMidpoint(first, second));
      this.state.pinchStartZoom = zoom;
      this.state.pinchStartPan = { x: panX, y: panY };
    }
  }

  private endTouchNavigationPointer(e: React.PointerEvent): void {
    if (e.pointerType !== 'touch' || !this.state.touchPointers.delete(e.pointerId)) return;
    this.rebaseTouchNavigation();
    if (this.state.touchPointers.size > 0) return;
    this.touchNavigation = false;
    this.state.panning = false;
    this.deps.store.setIsPanning(false);
  }

  private acceptsPointer(e: React.PointerEvent): boolean {
    return this.activePenId === null || e.pointerId === this.activePenId;
  }

  private getGestureBoundArrows(): ReadonlyMap<string, ReadonlySet<string>> {
    if (!this.state.bindingIndexReady) {
      this.state.boundArrowsByShape.clear();
      const nextIndex = buildBoundArrowsByShape(this.deps.store.getSnapshot().elements);
      this.state.boundArrowsByShape = nextIndex;
      this.state.bindingIndexReady = true;
    }
    return this.state.boundArrowsByShape;
  }

  private flushEraserAccumulator = (resetTrail = false): void => {
    if (this.eraserFlushId !== null) {
      if (this.deps.env.hasAnimationFrame()) {
        this.deps.env.cancelFrame(this.eraserFlushId);
      }
      this.eraserFlushId = null;
    }
    const batch = this.eraserPending;
    if (batch.length === 0) return;
    this.eraserPending = [];
    this.deps.store.setEraserPath(prev =>
      [...(resetTrail ? [] : prev), ...batch.map(({ x, y }) => ({ x, y }))].slice(-256)
    );
    const state = this.deps.store.getSnapshot();
    const radius = 20 / Math.max(state.zoom, 0.1);
    const samples: typeof batch = [];
    for (const point of batch) {
      const previous = this.lastEraserPoint ?? point;
      const steps = Math.min(
        512,
        Math.max(
          1,
          Math.ceil(
            Math.hypot(point.x - previous.x, point.y - previous.y) / Math.max(radius / 2, 0.1)
          )
        )
      );
      for (let step = 1; step <= steps; step++)
        samples.push({
          x: previous.x + ((point.x - previous.x) * step) / steps,
          y: previous.y + ((point.y - previous.y) * step) / steps,
          restore: point.restore,
        });
      this.lastEraserPoint = point;
    }
    for (const point of samples) {
      const candidates = this.deps.hitTest.spatialIndex.tree.search({
        minX: point.x - radius,
        minY: point.y - radius,
        maxX: point.x + radius,
        maxY: point.y + radius,
      });
      candidates.forEach(candidate => {
        const element = this.deps.hitTest.spatialIndex.byId.get(candidate.id);
        if (!element || element.locked || element.isDeleted) return;
        const lockOwner = state.elementLocks.get(element.id);
        if (lockOwner && lockOwner !== state.userId) return;
        if (
          isPointVisibleInParentFrame(point, element, state.elementsById) &&
          isPointNearElement(point, element, radius)
        ) {
          if (point.restore) this.eraserHitIdsRef.current.delete(element.id);
          else this.eraserHitIdsRef.current.add(element.id);
        }
      });
    }

    this.emitViewState();
  };

  private scheduleEraserFlush(): void {
    if (this.eraserFlushId !== null) return;
    if (!this.deps.env.hasAnimationFrame()) {
      this.flushEraserAccumulator();
      return;
    }
    this.eraserFlushId = this.deps.env.requestFrame(() => {
      this.eraserFlushId = null;
      this.flushEraserAccumulator();
    });
  }

  handleDragOver = (e: React.DragEvent): void => {
    if (!this.deps.readOnly) e.preventDefault();
  };

  handleDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault();
    if (this.deps.readOnly) return;
    const { x, y } = this.deps.getCanvasCoordinates(e);
    const files = Array.from(e.dataTransfer.files);

    const lifecycleVersion = this.lifecycleVersion;
    await dropImageFiles(
      files,
      { x, y },
      {
        uploadImage: file => this.deps.assets.uploadImage(file),
        loadImageDims: (src, maxSize) => this.deps.assets.loadImageDims(src, maxSize),
        makeId: () => this.deps.assets.makeId(),
        onElement: element => {
          if (!this.disposed && this.lifecycleVersion === lifecycleVersion && !this.deps.readOnly) {
            this.deps.addElement(element);
          }
        },
        onError: error => {
          logError('Failed to add image to canvas:', error);
          this.deps.env.reportImageError?.();
        },
      }
    );
  };

  handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const state = this.deps.store.getSnapshot();
    if (this.linearTool && this.linearVertices.length && this.finishLinearPath()) return;
    if (state.activeTool !== 'select') return;
    const point = this.deps.getCanvasCoordinates(e);
    const hit = this.deps.hitTest.getElementAtPosition(point.x, point.y);
    const parent = hit?.containerId ? state.elementsById.get(hit.containerId) : undefined;
    const link = hit?.link ?? parent?.link;
    if (link && (this.deps.readOnly || e.ctrlKey || e.metaKey)) {
      const id = internalElementId(link);
      if (id) navigateToElement(id);
      else if (isSafeHttpUrl(link)) window.open(link, '_blank', 'noopener,noreferrer');
      return;
    }
    if (this.deps.readOnly) return;
    this.editTextAt(point);
  };

  private editTextAt(point: { x: number; y: number }): boolean {
    const state = this.deps.store.getSnapshot();
    return handleDoubleClick(point, [...state.elements], {
      getElementAtPosition: this.deps.hitTest.getElementAtPosition,
      setTextInput: this.deps.store.setTextInput,
      canEdit: element => canTransformElement(element, state.elementLocks, state.userId),
    });
  }

  handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const target = e.target as HTMLElement;
    if (
      target.classList.contains('pointer-events-auto') ||
      e.button > 1 ||
      !this.acceptsPointer(e)
    ) {
      return;
    }
    if (this.touchNavigation && e.pointerType !== 'touch') {
      if (e.pointerType !== 'pen') return;
      this.state.touchPointers.clear();
      this.touchNavigation = false;
      this.state.panning = false;
      this.deps.store.setIsPanning(false);
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (e.pointerType === 'pen') this.activePenId = e.pointerId;
    this.state.boundArrowsByShape.clear();
    this.state.bindingIndexReady = false;

    if (e.pointerType === 'touch') {
      this.state.touchPointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
      });
      if (
        this.touchNavigation ||
        this.state.touchPointers.size >= 2 ||
        this.deps.store.getSnapshot().penMode
      ) {
        if (!this.touchNavigation) {
          this.cancelSceneGesture();
          this.touchNavigation = true;
          this.state.panning = true;
          this.deps.store.setIsPanning(true);
          this.deps.store.setCursorPosition(null);
        }
        this.rebaseTouchNavigation();
        return;
      }
    }

    const rawPoint = this.deps.getCanvasCoordinates(e);
    const currentTool = this.deps.store.getSnapshot().activeTool;
    const point = currentTool === 'select' ? rawPoint : this.deps.snapPointToGrid(rawPoint);
    const { x, y } = point;

    this.deps.collab.broadcastCursor(x, y);

    const isTemporaryPan = this.state.isSpacePressed || e.button === 1;
    if (currentTool === 'hand' || isTemporaryPan) {
      e.preventDefault();
      this.lastToolBeforeSpaceRef.current = null;
      this.state.panning = true;
      this.state.panStartClient = { x: e.clientX, y: e.clientY };
      this.deps.store.setIsPanning(true);
      return;
    }

    if (currentTool === 'laser') {
      this.deps.store.setIsDrawing(true);
      this.deps.env.dispatchEvent(new CustomEvent('dripl:laser-start', { detail: { x, y } }));
      return;
    }

    if (this.deps.readOnly) return;

    if (this.linearTool && currentTool !== this.linearTool) this.cancelSceneGesture();
    if (this.linearTool && this.linearVertices.length && currentTool === this.linearTool) {
      const last = this.linearVertices.at(-1)!;
      if (
        Math.hypot(x - last.x, y - last.y) <
        clickDragThresholdWorld(this.deps.store.getSnapshot().zoom)
      ) {
        if (this.linearVertices.length > 1) this.finishLinearPath();
      } else {
        this.linearVertices.push({ x, y });
        this.updateLinearPreview({ x, y }, e.shiftKey);
      }
      return;
    }

    if (currentTool === 'select') {
      const state = this.deps.store.getSnapshot();
      const canSelect = (element: DriplElement) =>
        canTransformElement(element, state.elementLocks, state.userId);
      const allHitElements = this.deps.hitTest.getElementsAtPosition(x, y).filter(canSelect);
      const element =
        e.ctrlKey || e.metaKey
          ? allHitElements[0]
          : (allHitElements.find(hit => state.selectedIds.has(hit.id)) ?? allHitElements[0]);
      if (element) {
        const deep = e.ctrlKey || e.metaKey;
        if (deep) this.editingGroup = groupAncestry(allHitElements[0]!).at(0) ?? null;
        else if (
          this.editingGroup &&
          !groupAncestry(allHitElements[0]!).includes(this.editingGroup)
        )
          this.editingGroup = null;
        const expand = (id: string) => {
          const hit = state.elementsById.get(id);
          if (deep) return new Set([id]);
          if (this.editingGroup && hit && groupAncestry(hit).includes(this.editingGroup))
            return selectionInGroup(hit, state.elements, this.editingGroup);
          return this.deps.store.expandSelectionWithGroups(new Set([id]), state.elements);
        };
        const clickedSet = expand(element.id);
        const topSet = expand(allHitElements[0]!.id);
        const currentHit = allHitElements.findIndex(hit => state.selectedIds.has(hit.id));
        const cycle = allHitElements[(currentHit + 1) % allHitElements.length]!;
        const filter = (ids: Set<string>) =>
          new Set(
            [...ids].filter(id => {
              const member = state.elementsById.get(id);
              return member && canSelect(member);
            })
          );
        const alreadySelected = state.selectedIds.has(element.id);
        // Defer toggling a selected item until release. Shift may constrain a drag.
        const nextSelection = alreadySelected
          ? deep
            ? clickedSet
            : state.selectedIds
          : e.shiftKey
            ? new Set([...state.selectedIds, ...clickedSet])
            : clickedSet;
        const editableSelection = new Set(
          [...nextSelection].filter(id => {
            const selected = state.elementsById.get(id);
            return selected && canSelect(selected);
          })
        );
        this.deps.store.setSelectedIds(editableSelection);
        const snapshot = new Map<string, DriplElement>();
        state.elements.forEach(member => {
          if (editableSelection.has(member.id)) snapshot.set(member.id, structuredClone(member));
        });
        this.state.pendingDrag =
          snapshot.size > 0
            ? {
                startPos: { x, y },
                snapshot,
                duplicate: e.altKey,
                clickSelection: filter(
                  e.shiftKey
                    ? new Set(
                        alreadySelected
                          ? [...editableSelection].filter(id => !clickedSet.has(id))
                          : editableSelection
                      )
                    : topSet
                ),
                altClickSelection: filter(expand(cycle.id)),
              }
            : null;
        this.state.pendingMarqueeStart = null;
      } else {
        this.editingGroup = null;
        const state = this.deps.store.getSnapshot();
        const selectionBounds = this.deps.store.getSelectionBounds(
          state.selectedIds,
          state.elements
        );
        if (
          selectionBounds &&
          x >= selectionBounds.minX &&
          x <= selectionBounds.maxX &&
          y >= selectionBounds.minY &&
          y <= selectionBounds.maxY
        ) {
          const snapshot = new Map<string, DriplElement>();
          state.elements.forEach(candidate => {
            if (!state.selectedIds.has(candidate.id)) return;
            if (!canTransformElement(candidate, state.elementLocks, state.userId)) return;
            snapshot.set(candidate.id, structuredClone(candidate));
          });

          if (snapshot.size > 0) {
            this.state.pendingDrag = { startPos: { x, y }, snapshot, duplicate: e.altKey };
            this.state.pendingMarqueeStart = null;
            return;
          }
        }

        if (!e.shiftKey) {
          this.deps.store.clearSelection();
        }
        this.state.pendingDrag = null;
        this.state.pendingMarqueeStart = { x, y };
      }
      return;
    }

    if (currentTool === 'text') {
      // Keep the browser's pointer-down focus change from blurring the new editor.
      e.preventDefault();
      if (this.editTextAt(rawPoint)) return;
      this.deps.store.setTextInput({ x, y, id: this.deps.assets.makeId(), value: '' });
      return;
    }

    if (currentTool === 'image') {
      const lifecycleVersion = this.lifecycleVersion;
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.hidden = true;
      document.body.appendChild(input);
      const detach = () => input.remove();
      input.onchange = async event => {
        const file = (event.target as HTMLInputElement).files?.[0];
        detach();
        if (file) {
          try {
            const imageUrl = await this.deps.assets.uploadImage(file);
            const dims = await this.deps.assets.loadImageDims(imageUrl, 500);
            const element: DriplElement = {
              id: this.deps.assets.makeId(),
              type: 'image',
              x: x - dims.displayWidth / 2,
              y: y - dims.displayHeight / 2,
              width: dims.displayWidth,
              height: dims.displayHeight,
              strokeColor: 'transparent',
              backgroundColor: 'transparent',
              strokeWidth: 0,
              opacity: 1,
              src: imageUrl,
            } as DriplElement;
            if (this.disposed || this.lifecycleVersion !== lifecycleVersion || this.deps.readOnly) {
              return;
            }
            this.deps.addElement(element);
            if (this.deps.store.getSnapshot().activeTool === 'image') {
              this.deps.maybeRevertToSelectTool('image');
            }
          } catch (error) {
            logError('Failed to upload image:', error);
            this.deps.env.reportImageError?.();
          }
        }
      };
      input.addEventListener('cancel', detach, { once: true });
      input.click();
      return;
    }

    if (currentTool === 'eraser') {
      this.deps.store.setIsDrawing(true);
      this.eraserHitIdsRef.current.clear();

      if (this.eraserFlushId !== null) {
        if (this.deps.env.hasAnimationFrame()) {
          this.deps.env.cancelFrame(this.eraserFlushId);
        }
        this.eraserFlushId = null;
      }
      this.lastEraserPoint = null;
      this.eraserPending = [{ x, y, restore: e.altKey }];
      this.flushEraserAccumulator(true);
      return;
    }

    if (
      currentTool === 'rectangle' ||
      currentTool === 'ellipse' ||
      currentTool === 'diamond' ||
      currentTool === 'arrow' ||
      currentTool === 'line' ||
      currentTool === 'freedraw' ||
      currentTool === 'frame' ||
      currentTool === 'embed'
    ) {
      const state = this.deps.store.getSnapshot();
      if (
        currentTool === 'line' ||
        (currentTool === 'arrow' && state.currentArrowStyle !== 'elbow')
      ) {
        this.linearStart = { x, y };
        this.linearTool = currentTool;
      }
      this.deps.drawing.startDrawing(
        { x, y },
        currentTool,
        {
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          pressure: e.pressure,
          pointerType: e.pointerType,
        },
        {
          strokeColor: state.currentStrokeColor,
          backgroundColor: state.currentBackgroundColor,
          strokeWidth: state.currentStrokeWidth,
          opacity: 1,
          roughness: state.currentRoughness,
          strokeStyle: state.currentStrokeStyle,
          fillStyle: state.currentFillStyle,
          arrowStyle: state.currentArrowStyle,
        },
        state.elements as DriplElement[]
      );
      this.deps.store.setIsDrawing(true);
      return;
    }
  };

  private snapResizeDelta(
    frame: { x: number; y: number; width: number; height: number },
    handle: string,
    dx: number,
    dy: number,
    event: React.PointerEvent,
    excluded: ReadonlySet<string>
  ) {
    const state = this.deps.store.getSnapshot();
    this.snapGuides = [];
    if (
      !state.objectSnap ||
      state.gridEnabled ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      !/^[nsew]{1,2}$/.test(handle)
    ) {
      this.emitViewState();
      return { dx, dy };
    }
    const x = frame.x + (handle.includes('e') ? frame.width : 0) + dx;
    const y = frame.y + (handle.includes('s') ? frame.height : 0) + dy;
    const distance = 400 / state.zoom;
    const candidates = this.deps.hitTest.spatialIndex.tree.search({
      minX: x - distance,
      maxX: x + distance,
      minY: y - distance,
      maxY: y + distance,
    });
    const targets = candidates.flatMap(candidate => {
      const item = state.elementsById.get(candidate.id);
      return item && !item.isDeleted && !excluded.has(item.id) && !item.containerId ? [item] : [];
    });
    const result = snapSelection(
      { minX: x, maxX: x, minY: y, maxY: y },
      targets,
      0,
      0,
      6 / state.zoom,
      !/[ew]/.test(handle),
      !/[ns]/.test(handle),
      false
    );
    this.snapGuides = result.guides;
    this.emitViewState();
    return { dx: dx + result.dx, dy: dy + result.dy };
  }

  handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!this.acceptsPointer(e)) return;
    const isTrackedTouch = e.pointerType === 'touch' && this.state.touchPointers.has(e.pointerId);
    const clientPoint = { x: e.clientX, y: e.clientY };
    if (isTrackedTouch) this.state.touchPointers.set(e.pointerId, clientPoint);

    if (this.touchNavigation) {
      if (!isTrackedTouch) return;
      const { touchPointers, pinchStartMid } = this.state;
      if (touchPointers.size === 1) {
        this.panToClient(clientPoint);
      } else if (touchPointers.size === 2 && pinchStartMid) {
        const [first, second] = touchPointers.values();
        if (first && second) {
          const mid = this.toContainerPoint(pinchMidpoint(first, second));
          const { zoom, panX, panY } = pinchZoomTransform(
            {
              mid: pinchStartMid,
              zoom: this.state.pinchStartZoom,
              pan: this.state.pinchStartPan,
              distance: this.state.pinchStartDistance,
            },
            mid,
            pinchDistance(first, second)
          );

          this.deps.store.setViewport(zoom, panX, panY);
        }
      }
      return;
    }

    const { x, y } = this.deps.getCanvasCoordinates(e);
    const currentTool = this.deps.store.getSnapshot().activeTool;
    this.deps.store.setCursorPosition({ x, y });
    this.deps.collab.broadcastCursor(x, y);

    if (this.state.panning && this.state.panStartClient) {
      this.panToClient(clientPoint);
      return;
    }

    const state = this.deps.store.getSnapshot();
    if (state.marqueeSelection?.active) {
      this.deps.store.setMarqueeSelection({ ...state.marqueeSelection, end: { x, y } });
      return;
    }

    const pendingDrag = this.state.pendingDrag;
    if (pendingDrag && !this.state.dragging) {
      const threshold = clickDragThresholdWorld(this.deps.store.getSnapshot().zoom);
      if (Math.hypot(x - pendingDrag.startPos.x, y - pendingDrag.startPos.y) >= threshold) {
        this.state.pendingDrag = null;
        let initial = pendingDrag.snapshot;
        const duplicate = pendingDrag.duplicate || e.altKey;
        if (duplicate) {
          const sources = [...initial.keys()].map(id => state.elementsById.get(id));
          const editable = sources.filter(
            (el): el is DriplElement =>
              !!el && canTransformElement(el, state.elementLocks, state.userId)
          );
          if (editable.length !== initial.size) return;
          const result = this.deps.store.duplicateForDrag?.(editable);
          if (!result) return;
          this.finishGestureHistory = result.finish;
          this.dragSources = new Set(initial.keys());
          initial = new Map(result.copies.map(copy => [copy.id, copy]));
          this.deps.store.setSelectedIds(
            new Set(
              result.copies
                .filter(copy => !copy.containerId && !copy.boundElementId)
                .map(copy => copy.id)
            )
          );
        }
        this.state.dragging = true;
        this.state.historyPushed = !!duplicate;
        this.state.dragStartCanvasPos = pendingDrag.startPos;
        this.state.dragInitialElements = initial;
        this.deps.store.setIsDragging(true);
        const ids = Array.from(initial.keys());
        this.deps.store.setEditingElementId(ids.length === 1 ? (ids[0] ?? null) : null);
        if (ids.length > 0) this.deps.collab.lockElementsForGesture(initial.keys());
      }
    }

    const pendingMarquee = this.state.pendingMarqueeStart;
    if (pendingMarquee) {
      const threshold = clickDragThresholdWorld(this.deps.store.getSnapshot().zoom);
      if (Math.hypot(x - pendingMarquee.x, y - pendingMarquee.y) >= threshold) {
        this.state.pendingMarqueeStart = null;
        this.deps.store.setMarqueeSelection({ start: pendingMarquee, end: { x, y }, active: true });
      }
    }

    if (currentTool === 'laser' && this.deps.store.getSnapshot().isDrawing) {
      this.deps.env.dispatchEvent(new CustomEvent('dripl:laser-move', { detail: { x, y } }));
      return;
    }

    if (this.deps.readOnly) return;

    if (
      this.state.resizing &&
      this.state.resizeInitialEls &&
      this.state.resizeGroupFrame &&
      this.state.resizeStartCanvasPos
    ) {
      const dx = x - this.state.resizeStartCanvasPos.x;
      const dy = y - this.state.resizeStartCanvasPos.y;
      if (shouldPushHistory(this.state.historyPushed, dx, dy)) {
        this.captureHistory();
        this.state.historyPushed = true;
      }
      const snapped = this.snapResizeDelta(
        this.state.resizeGroupFrame,
        this.state.resizeHandle ?? 'se',
        dx,
        dy,
        e,
        new Set(this.state.resizeInitialEls.keys())
      );
      const mapped = groupResizeMapping(
        this.state.resizeInitialEls,
        this.state.resizeGroupFrame,
        this.state.resizeHandle ?? 'se',
        snapped.dx,
        snapped.dy,
        { shiftKey: e.shiftKey, altKey: e.altKey }
      );
      const updates = new Map(
        [...mapped].map(([id, element]) => [
          id,
          pickElementFields(element, [
            'x',
            'y',
            'width',
            'height',
            ...(element.type === 'text' ? ['fontSize'] : []),
            ...('points' in element ? ['points'] : []),
          ]),
        ])
      );
      this.applyGestureUpdates(
        resolveGestureUpdates(
          this.deps.store.getSnapshot().elementsById as ReadonlyMap<string, DriplElement>,
          updates,
          this.getGestureBoundArrows()
        )
      );
      return;
    }

    if (this.state.resizing && this.state.resizeInitialEl && this.state.resizeStartCanvasPos) {
      const el = this.state.resizeInitialEl;
      const handle = this.state.resizeHandle!;
      const dx = x - this.state.resizeStartCanvasPos.x;
      const dy = y - this.state.resizeStartCanvasPos.y;
      if (shouldPushHistory(this.state.historyPushed, dx, dy)) {
        this.captureHistory();
        this.state.historyPushed = true;
      }

      const isArrowEndpoint = handle === 'arrow-start' || handle === 'arrow-end';
      const arrowPointMatch =
        typeof handle === 'string' && handle.startsWith('arrow-point-')
          ? parseInt(handle.slice('arrow-point-'.length), 10)
          : -1;
      const arrowInsertMatch =
        typeof handle === 'string' && handle.startsWith('arrow-insert-')
          ? parseInt(handle.slice('arrow-insert-'.length), 10)
          : -1;

      if (arrowInsertMatch >= 0) {
        const updatedElement = insertLinearMidpoint(el, arrowInsertMatch);
        if (!updatedElement) return;

        if (el.id)
          this.applyGestureUpdates(
            new Map([
              [el.id, pickElementFields(updatedElement, ['x', 'y', 'width', 'height', 'points'])],
            ])
          );

        this.state.resizeHandle = `arrow-point-${arrowInsertMatch}` as string;
        this.state.resizeInitialEl = updatedElement;
        this.state.resizeStartCanvasPos = { x, y };
        this.state.historyPushed = true;
        return;
      }

      if (isArrowEndpoint || arrowPointMatch >= 0) {
        const pointCount =
          'points' in el && Array.isArray((el as { points?: unknown }).points)
            ? (el as { points: unknown[] }).points.length
            : 0;
        const idx =
          handle === 'arrow-start' ? 0 : handle === 'arrow-end' ? pointCount - 1 : arrowPointMatch;
        const dragged = dragLinearPoint(el, idx, dx, dy);
        if (!dragged) return;
        const target = dragged.movedPoint;
        const updatedElement = dragged.element;

        const startOrEnd =
          handle === 'arrow-start' ? 'start' : handle === 'arrow-end' ? 'end' : null;

        if (startOrEnd) {
          const allElements = this.deps.store.getSnapshot().elements as DriplElement[];
          const bindingResult = resolveEndpointDragBinding({
            arrow: dragged.element as LinearElement,
            startOrEnd,
            target,
            elements: allElements,
          });
          this.updateHoveredBindingId(bindingResult.hoveredBindingId);
          if (!el.id) return;
          const arrowPatch = pickElementFields(bindingResult.updatedArrow, [
            'x',
            'y',
            'width',
            'height',
            'points',
          ]);
          bindingResult.shapeSideUpdates.set(el.id, {
            ...arrowPatch,
            startBinding: bindingResult.updatedArrow.startBinding,
            endBinding: bindingResult.updatedArrow.endBinding,
          });
          const updates = resolveGestureBindingUpdates(
            this.deps.store.getSnapshot().elementsById,
            bindingResult.shapeSideUpdates,
            new Map(),
            { includeBoundArrows: false }
          );
          this.applyGestureUpdates(updates);
          return;
        }

        if (el.id)
          this.applyGestureUpdates(
            new Map([
              [el.id, pickElementFields(updatedElement, ['x', 'y', 'width', 'height', 'points'])],
            ])
          );
        return;
      }

      const storeState = this.deps.store.getSnapshot();
      const snapped = el.angle
        ? { dx, dy }
        : this.snapResizeDelta(el, handle, dx, dy, e, new Set([el.id]));
      const frame = computeBoxResize(el, handle, snapped.dx, snapped.dy, {
        shiftKey: e.shiftKey,
        gridEnabled: storeState.gridEnabled && !e.ctrlKey && !e.metaKey,
        gridSize: storeState.gridSize,
        snapPoint: this.deps.snapPointToGrid,
      });
      let newX = frame.x;
      let newY = frame.y;
      const newWidth = frame.width;
      const newHeight = frame.height;

      const origEl = this.state.resizeInitialEl || el;
      const resizeHandle = handle as 'n' | 'e' | 's' | 'w' | 'ne' | 'se' | 'sw' | 'nw';
      const resizeFlags = {
        shouldMaintainAspectRatio: e.shiftKey,
        shouldResizeFromCenter: e.altKey,
      };

      const isLinearElement =
        (el.type === 'arrow' || el.type === 'line' || el.type === 'freedraw') &&
        el.points &&
        el.points.length > 0;
      let packageResize: Partial<DriplElement> | null = null;
      if (el.type !== 'text') {
        packageResize = resizeSingleElement(
          newWidth,
          newHeight,
          el,
          origEl,
          resizeHandle,
          resizeFlags
        );
        if ((el.angle || 0) !== 0) {
          if (typeof packageResize.x === 'number') newX = packageResize.x;
          if (typeof packageResize.y === 'number') newY = packageResize.y;
        }
      }

      const updatedElement: Partial<DriplElement> = {
        x: newX,
        y: newY,
        width: newWidth,
        height: newHeight,
      };

      if (el.type === 'text') {
        const resizedProps = resizeSingleElement(
          newWidth,
          newHeight,
          el,
          this.state.resizeInitialEl || el,
          handle as 'n' | 'e' | 's' | 'w' | 'ne' | 'se' | 'sw' | 'nw',
          { shouldMaintainAspectRatio: e.shiftKey, shouldResizeFromCenter: e.altKey }
        );
        Object.assign(updatedElement, resizedProps);
      } else if (isLinearElement && packageResize?.points) {
        updatedElement.points = packageResize.points;
      }

      if (el.id) {
        this.applyGestureUpdates(
          resolveGestureUpdates(
            this.deps.store.getSnapshot().elementsById as ReadonlyMap<string, DriplElement>,
            new Map([[el.id, updatedElement]]),
            this.getGestureBoundArrows()
          )
        );
      }
      return;
    }

    if (this.state.rotating && this.state.rotateInitialEls && this.state.rotateCenter) {
      const center = this.state.rotateCenter;
      const pointerAngle = Math.atan2(y - center.y, x - center.x);
      const rawDelta = normalizeRotationDelta(pointerAngle - this.state.rotateStartAngle);
      const delta = e.shiftKey ? Math.round(rawDelta / (Math.PI / 12)) * (Math.PI / 12) : rawDelta;
      if (!this.state.historyPushed) {
        this.captureHistory();
        this.state.historyPushed = true;
      }
      this.applyGestureUpdates(
        resolveGestureUpdates(
          this.deps.store.getSnapshot().elementsById as ReadonlyMap<string, DriplElement>,
          new Map(
            [...groupRotateMapping(this.state.rotateInitialEls, center, delta)].map(
              ([id, element]) => [id, pickElementFields(element, ['x', 'y', 'angle'])]
            )
          ),
          this.getGestureBoundArrows(),
          { includeBoundArrows: false }
        )
      );
      return;
    }

    if (this.state.rotating && this.state.rotateInitialEl) {
      const el = this.state.rotateInitialEl;
      const rawAngle = computeRotationAngle(el, x, y);
      const angle = e.shiftKey ? Math.round(rawAngle / (Math.PI / 12)) * (Math.PI / 12) : rawAngle;
      if (!this.state.historyPushed) {
        this.captureHistory();
        this.state.historyPushed = true;
      }
      const updatedElement: Partial<DriplElement> = { angle };
      if (el.id) {
        this.applyGestureUpdates(
          resolveGestureUpdates(
            this.deps.store.getSnapshot().elementsById as ReadonlyMap<string, DriplElement>,
            new Map([[el.id, updatedElement]]),
            this.getGestureBoundArrows(),
            { includeBoundArrows: false }
          )
        );
      }
      return;
    }

    if (this.state.dragging && this.state.dragInitialElements && this.state.dragStartCanvasPos) {
      if (e.altKey && !this.dragSources && this.deps.store.duplicateForDrag) {
        const sourceIds = new Set(this.state.dragInitialElements.keys());
        this.restoreGestureUpdates();
        this.clearGestureChanges(true);
        const live = this.deps.store.getSnapshot();
        const sources = [...sourceIds].flatMap(id => {
          const element = live.elementsById.get(id);
          return element && canTransformElement(element, live.elementLocks, live.userId)
            ? [element]
            : [];
        });
        const result =
          sources.length === sourceIds.size ? this.deps.store.duplicateForDrag(sources) : null;
        if (result) {
          this.deps.collab.unlockGestureElements();
          this.dragSources = sourceIds;
          this.finishGestureHistory = result.finish;
          this.state.dragInitialElements = new Map(result.copies.map(copy => [copy.id, copy]));
          this.state.historyPushed = true;
          this.deps.store.setEditingElementId(null);
          this.deps.store.setSelectedIds(
            new Set(
              result.copies
                .filter(copy => !copy.containerId && !copy.boundElementId)
                .map(copy => copy.id)
            )
          );
          this.deps.collab.lockElementsForGesture(this.state.dragInitialElements.keys());
        } else {
          this.state.historyPushed = false;
        }
      }
      const totalDeltaX = x - this.state.dragStartCanvasPos.x;
      const totalDeltaY = y - this.state.dragStartCanvasPos.y;

      if (shouldPushHistory(this.state.historyPushed, totalDeltaX, totalDeltaY)) {
        this.captureHistory();
        this.state.historyPushed = true;
      }

      // Snap one anchor so the selection keeps its relative spacing.
      const bounds = this.deps.store.getSelectionBounds(
        new Set(this.state.dragInitialElements.keys()),
        [...this.state.dragInitialElements.values()]
      );
      const initialElements = [...this.state.dragInitialElements.values()];
      const anchor = initialElements.length
        ? {
            x: Math.min(...initialElements.map(element => element.x)),
            y: Math.min(...initialElements.map(element => element.y)),
          }
        : undefined;
      let moveX = totalDeltaX;
      let moveY = totalDeltaY;
      if (state.gridEnabled && anchor && !e.ctrlKey && !e.metaKey) {
        const snapped = this.deps.snapPointToGrid({ x: anchor.x + moveX, y: anchor.y + moveY });
        moveX = snapped.x - anchor.x;
        moveY = snapped.y - anchor.y;
      }
      if (e.shiftKey) {
        if (Math.abs(totalDeltaY) > Math.abs(totalDeltaX)) moveX = 0;
        else moveY = 0;
      }

      if (state.objectSnap && bounds && !e.ctrlKey && !e.metaKey && !state.gridEnabled) {
        const area = this.deps.hitTest.spatialIndex.tree.search({
          minX: bounds.minX + moveX - 400 / state.zoom,
          maxX: bounds.maxX + moveX + 400 / state.zoom,
          minY: bounds.minY + moveY - 400 / state.zoom,
          maxY: bounds.maxY + moveY + 400 / state.zoom,
        });
        const targets = area.flatMap(item => {
          const element = state.elementsById.get(item.id);
          return element &&
            !element.isDeleted &&
            !this.state.dragInitialElements!.has(item.id) &&
            !element.containerId &&
            !element.boundElementId
            ? [element]
            : [];
        });
        const snapped = snapSelection(
          bounds,
          targets,
          moveX,
          moveY,
          6 / state.zoom,
          e.shiftKey && moveX === 0,
          e.shiftKey && moveY === 0
        );
        moveX = snapped.dx;
        moveY = snapped.dy;
        this.snapGuides = snapped.guides;
      } else this.snapGuides = [];
      this.emitViewState();
      const primaryUpdates = new Map<string, Partial<DriplElement>>();
      this.state.dragInitialElements.forEach((initialEl, id) => {
        primaryUpdates.set(id, { x: initialEl.x + moveX, y: initialEl.y + moveY });
      });
      this.applyGestureUpdates(
        resolveGestureUpdates(
          this.deps.store.getSnapshot().elementsById as ReadonlyMap<string, DriplElement>,
          primaryUpdates,
          this.getGestureBoundArrows()
        )
      );

      return;
    }

    if (!this.deps.store.getSnapshot().isDrawing) return;

    if (currentTool === 'eraser') {
      this.eraserPending.push({ x, y, restore: e.altKey });
      this.scheduleEraserFlush();
      return;
    }

    if (
      currentTool === 'rectangle' ||
      currentTool === 'ellipse' ||
      currentTool === 'diamond' ||
      currentTool === 'arrow' ||
      currentTool === 'line' ||
      currentTool === 'freedraw' ||
      currentTool === 'frame' ||
      currentTool === 'embed'
    ) {
      const snapped = this.deps.snapPointToGrid({ x, y });
      if (this.linearVertices.length) {
        this.updateLinearPreview(snapped, e.shiftKey);
        return;
      }
      this.deps.drawing.updateDrawing(
        snapped,
        {
          shiftKey: e.shiftKey || false,
          altKey: e.altKey,
          pressure: e.pressure,
          pointerType: e.pointerType,
          simulatePressure: e.pointerType !== 'pen',
        },
        this.deps.store.getSnapshot().elements as DriplElement[]
      );

      if (currentTool === 'arrow') {
        const snapshot = this.deps.store.getSnapshot();
        const { hoveredBindingId, startPointBindingId } = detectArrowDrawingBindingHover(
          snapshot.draftElement as DriplElement | null | undefined,
          snapshot.elements as DriplElement[]
        );
        this.updateHoveredBindingId(hoveredBindingId);
        this.updateStartPointBindingId(startPointBindingId);
      }

      return;
    }
  };

  private updateLinearPreview(point: { x: number; y: number }, shiftKey: boolean) {
    this.deps.drawing.updateDrawing(point, { shiftKey, fixedPoints: this.linearVertices }, [
      ...this.deps.store.getSnapshot().elements,
    ]);
  }

  finishLinearPath = (): boolean => {
    if (!this.linearTool || !this.linearVertices.length) return false;
    const tool = this.linearTool;
    if (this.linearVertices.length > 1) {
      this.updateLinearPreview(this.linearVertices.at(-1)!, false);
      this.deps.drawing.finishDrawing();
    } else this.deps.drawing.cancelDrawing();
    this.linearTool = null;
    this.linearStart = null;
    this.linearVertices = [];
    this.deps.store.setIsDrawing(false);
    this.deps.maybeRevertToSelectTool(tool);
    return true;
  };

  removeLinearVertex = (): boolean => {
    if (!this.linearTool || !this.linearVertices.length) return false;
    this.linearVertices.pop();
    if (!this.linearVertices.length) this.cancelSceneGesture();
    else this.updateLinearPreview(this.linearVertices.at(-1)!, false);
    return true;
  };

  handlePointerUp = (e?: React.PointerEvent): void => {
    if (e && !this.acceptsPointer(e)) return;
    this.activePenId = null;
    if (this.touchNavigation) {
      if (e) this.endTouchNavigationPointer(e);
      else this.cancelActiveGesture();
      return;
    }
    this.snapGuides = [];
    this.emitViewState();
    const currentTool = this.deps.store.getSnapshot().activeTool;
    if (e?.pointerType === 'touch') this.state.touchPointers.delete(e.pointerId);
    this.deps.store.setCursorPosition(null);

    if (this.state.panning) {
      this.state.panning = false;
      this.state.panStartClient = null;
      this.deps.store.setIsPanning(false);
      if (
        !this.state.isSpacePressed &&
        currentTool === 'hand' &&
        this.lastToolBeforeSpaceRef.current &&
        this.lastToolBeforeSpaceRef.current !== 'hand'
      ) {
        this.deps.store.setActiveTool(this.lastToolBeforeSpaceRef.current as ActiveTool);
      }
      return;
    }

    const state = this.deps.store.getSnapshot();
    if (state.marqueeSelection?.active) {
      const rect = normalizeMarquee(state.marqueeSelection.start, state.marqueeSelection.end);
      const candidates = this.deps.hitTest.spatialIndex.tree.search(rect);
      const candidateIds = new Set(candidates.map(c => c.id));
      const hitIds = matchMarqueeElements(
        state.elements.filter(element =>
          canTransformElement(element, state.elementLocks, state.userId)
        ),
        rect,
        state.marqueeSelectionMode,
        candidateIds
      );
      const expandedHitIds = this.deps.store.expandSelectionWithGroups(hitIds, state.elements);
      if (state.marqueeSelectionMode === 'contained') {
        for (const id of [...hitIds]) {
          const members = this.deps.store.expandSelectionWithGroups(new Set([id]), state.elements);
          if ([...members].some(member => !hitIds.has(member))) {
            for (const member of members) expandedHitIds.delete(member);
          }
        }
      }
      for (const id of expandedHitIds) {
        const element = state.elementsById.get(id);
        if (!element || !canTransformElement(element, state.elementLocks, state.userId))
          expandedHitIds.delete(id);
      }

      if (e?.shiftKey) {
        this.deps.store.setSelectedIds(
          this.deps.store.expandSelectionWithGroups(
            new Set([...state.selectedIds, ...expandedHitIds]),
            state.elements
          )
        );
      } else {
        this.deps.store.setSelectedIds(expandedHitIds);
      }
      this.deps.store.setMarqueeSelection(null);
      return;
    }

    if (this.state.pendingMarqueeStart) {
      this.state.pendingMarqueeStart = null;
      return;
    }
    if (this.state.pendingDrag?.clickSelection) {
      this.deps.store.setSelectedIds(
        e?.altKey || this.state.pendingDrag.duplicate
          ? (this.state.pendingDrag.altClickSelection ?? this.state.pendingDrag.clickSelection)
          : this.state.pendingDrag.clickSelection
      );
    }
    this.state.pendingDrag = null;
    if (currentTool !== 'eraser') this.clearGestureChanges();

    if (this.state.resizing) {
      const state = this.deps.store.getSnapshot();
      const groupIds = this.state.resizeInitialEls
        ? Array.from(this.state.resizeInitialEls.keys())
        : null;
      if (groupIds) {
        for (const id of groupIds) this.deps.updateElement(id, {});
      }
      finalizeResizeGesture(this.state, {
        editingId: state.isEditingElementId,
        resizedId: groupIds ? undefined : this.state.resizeInitialEl?.id,
        clearHoverBinding: () => this.updateHoveredBindingId(null),
        commitTransient: (id, updates) => this.deps.updateElement(id, updates),
        setIsActive: this.deps.store.setIsResizing,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      return;
    }

    if (this.state.rotating) {
      finalizeRotateGesture(this.state, {
        editingId: this.deps.store.getSnapshot().isEditingElementId,
        setIsActive: this.deps.store.setIsRotating,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      return;
    }

    if (this.state.dragging) {
      const { dragInitialElements } = this.state;
      if (!this.deps.readOnly && dragInitialElements) {
        const snapshot = this.deps.store.getSnapshot();
        const updates = getFrameMembershipUpdates(
          dragInitialElements,
          snapshot.elements,
          snapshot.elementsById
        );
        if (updates.size > 0) this.deps.updateElementsTransient(updates);
      }
      finalizeDragGesture(this.state, {
        editingId: this.deps.store.getSnapshot().isEditingElementId,
        setIsActive: this.deps.store.setIsDragging,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      return;
    }

    if (this.deps.store.getSnapshot().isDrawing) {
      if (currentTool === 'laser') {
        this.deps.store.setIsDrawing(false);
        this.deps.env.dispatchEvent(new CustomEvent('dripl:laser-end'));
        return;
      }

      if (currentTool === 'eraser') {
        this.flushEraserAccumulator();
        const live = this.deps.store.getSnapshot();
        const doomed = new Set<string>();
        for (const seed of this.eraserHitIdsRef.current) {
          const cascade = this.deps.store.collectCascadeDeleteIds([seed]);
          if (
            cascade.every(id => {
              const element = live.elementsById.get(id);
              return !element || canTransformElement(element, live.elementLocks, live.userId);
            })
          )
            cascade.forEach(id => doomed.add(id));
        }
        if (doomed.size) this.deps.store.deleteElements([...doomed]);
        this.clearGestureChanges();

        this.deps.store.setEraserPath([]);
        this.eraserHitIdsRef.current.clear();
        this.emitViewState();
        this.deps.store.setIsDrawing(false);
        this.deps.maybeRevertToSelectTool('eraser');
        return;
      }

      if (
        currentTool === 'rectangle' ||
        currentTool === 'ellipse' ||
        currentTool === 'diamond' ||
        currentTool === 'arrow' ||
        currentTool === 'line' ||
        currentTool === 'freedraw' ||
        currentTool === 'frame' ||
        currentTool === 'embed'
      ) {
        if (currentTool === 'embed') {
          const draft = this.deps.store.getSnapshot().draftElement;
          const url = draft && 'url' in draft && typeof draft.url === 'string' ? draft.url : '';
          this.deps.store.clearPendingEmbed();
          if (!url) {
            this.deps.drawing.cancelDrawing();
            this.deps.store.setIsDrawing(false);
            this.deps.maybeRevertToSelectTool(currentTool);
            return;
          }
        }
        if (this.linearTool && this.linearStart && e) {
          const point = this.deps.getCanvasCoordinates(e);
          if (this.linearVertices.length) return;
          if (
            Math.hypot(point.x - this.linearStart.x, point.y - this.linearStart.y) <
            clickDragThresholdWorld(state.zoom)
          ) {
            this.linearVertices = [this.linearStart];
            return;
          }
        }
        this.linearTool = null;
        this.linearStart = null;
        const finishedElement = this.deps.drawing.finishDrawing();
        if (finishedElement) {
          if (finishedElement.type === 'frame') {
            this.deps.applyFrameGrouping(finishedElement);
          }
          if (finishedElement.type === 'embed') {
            this.deps.store.clearPendingEmbed();
          }
        }
        this.deps.store.setIsDrawing(false);
        this.deps.maybeRevertToSelectTool(currentTool);
        return;
      }

      this.deps.store.setIsDrawing(false);
    }
  };

  handlePointerCancel = (e: React.PointerEvent): void => {
    if (!this.acceptsPointer(e)) return;
    if (this.touchNavigation) this.endTouchNavigationPointer(e);
    else this.cancelActiveGesture();
  };

  cancelActiveGesture = (): boolean => {
    this.activePenId = null;
    const hadScope = this.editingGroup !== null;
    this.editingGroup = null;
    this.state.touchPointers.clear();
    this.touchNavigation = false;
    this.rebaseTouchNavigation();
    return this.cancelSceneGesture() || hadScope;
  };

  private cancelSceneGesture(): boolean {
    const interaction = this.state;
    const state = this.deps.store.getSnapshot();
    let cancelled = false;

    interaction.pendingDrag = null;
    interaction.pendingMarqueeStart = null;

    if (interaction.panning) {
      interaction.panning = false;
      interaction.panStartClient = null;
      this.deps.store.setIsPanning(false);
      cancelled = true;
    }

    if (state.marqueeSelection?.active) {
      this.deps.store.setMarqueeSelection(null);
      cancelled = true;
    }

    if (interaction.dragging && interaction.dragInitialElements) {
      if (this.dragSources) {
        this.deps.store.deleteElements([...interaction.dragInitialElements.keys()], {
          skipHistory: true,
        });
        this.deps.store.setSelectedIds(this.dragSources);
      } else {
        this.restoreGestureUpdates();
      }
      finalizeDragGesture(interaction, {
        editingId: state.isEditingElementId,
        setIsActive: this.deps.store.setIsDragging,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      cancelled = true;
    }

    if (interaction.resizing && (interaction.resizeInitialEl || interaction.resizeInitialEls)) {
      this.restoreGestureUpdates();
      finalizeResizeGesture(interaction, {
        editingId: state.isEditingElementId,
        resizedId: undefined,
        clearHoverBinding: () => this.updateHoveredBindingId(null),
        commitTransient: () => {},
        setIsActive: this.deps.store.setIsResizing,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      cancelled = true;
    }

    if (interaction.rotating && (interaction.rotateInitialEl || interaction.rotateInitialEls)) {
      this.restoreGestureUpdates();
      finalizeRotateGesture(interaction, {
        editingId: state.isEditingElementId,
        setIsActive: this.deps.store.setIsRotating,
        setEditingElementId: this.deps.store.setEditingElementId,
        unlockElement: this.deps.collab.unlockElement,
        unlockGestureElements: this.deps.collab.unlockGestureElements,
      });
      cancelled = true;
    }

    if (state.isDrawing) {
      const tool = state.activeTool;
      if (tool === 'laser') {
        this.deps.env.dispatchEvent(new CustomEvent('dripl:laser-end'));
      } else if (tool === 'eraser') {
        if (this.eraserFlushId !== null && this.deps.env.hasAnimationFrame()) {
          this.deps.env.cancelFrame(this.eraserFlushId);
          this.eraserFlushId = null;
        }
        this.eraserPending = [];
        this.eraserHitIdsRef.current.clear();

        this.deps.store.setEraserPath([]);
      } else {
        this.deps.drawing.cancelDrawing();
      }
      this.deps.store.setIsDrawing(false);
      cancelled = true;
    }

    this.linearTool = null;
    this.linearStart = null;
    this.linearVertices = [];
    this.snapGuides = [];
    this.clearGestureChanges(true);
    this.updateHoveredBindingId(null);
    this.updateStartPointBindingId(null);
    return cancelled;
  }

  beginResize = (handle: ResizeHandle, e: React.PointerEvent): void => {
    e.stopPropagation();
    if (this.deps.readOnly) return;
    const state = this.deps.store.getSnapshot();
    const selectedIdsArray = Array.from(state.selectedIds);
    if (selectedIdsArray.length === 0) return;

    if (selectedIdsArray.length > 1) {
      const members = state.elements.filter(
        el =>
          state.selectedIds.has(el.id) && canTransformElement(el, state.elementLocks, state.userId)
      );
      if (members.length === 0) return;
      const frame = unionFrame(members);
      if (!frame) return;
      const snapshot = new Map<string, DriplElement>();
      for (const el of members) snapshot.set(el.id, JSON.parse(JSON.stringify(el)));

      this.state.resizing = true;
      this.state.historyPushed = false;
      this.state.resizeHandle = handle;
      this.state.resizeStartCanvasPos = this.deps.getCanvasCoordinates(e);
      this.state.resizeInitialEl = null;
      this.state.resizeInitialEls = snapshot;
      this.state.resizeGroupFrame = frame;

      this.deps.store.setIsResizing(true);
      this.deps.store.setEditingElementId(null);
      this.deps.collab.lockElementsForGesture(snapshot.keys());

      const canvas = this.deps.containerRef?.current?.querySelector(
        'canvas[data-layer="interactive"]'
      ) as HTMLCanvasElement | null;
      if (canvas) canvas.setPointerCapture(e.pointerId);
      return;
    }

    const element = state.elements.find(el => el.id === selectedIdsArray[0]);
    if (!element || !canTransformElement(element, state.elementLocks, state.userId)) return;

    const startPos = this.deps.getCanvasCoordinates(e);

    const frozenEl: DriplElement = JSON.parse(JSON.stringify(element));

    this.state.resizing = true;
    this.state.historyPushed = false;
    this.state.resizeHandle = handle;
    this.state.resizeStartCanvasPos = startPos;
    this.state.resizeInitialEl = frozenEl;

    this.deps.store.setIsResizing(true);
    this.deps.store.setEditingElementId(element.id);
    this.deps.collab.lockElementsForGesture([element.id]);

    const canvas = this.deps.containerRef?.current?.querySelector(
      'canvas[data-layer="interactive"]'
    ) as HTMLCanvasElement | null;
    if (canvas) canvas.setPointerCapture(e.pointerId);
  };

  beginRotate = (e: React.PointerEvent): void => {
    e.stopPropagation();
    if (this.deps.readOnly) return;
    const state = this.deps.store.getSnapshot();
    const selectedIdsArray = Array.from(state.selectedIds);
    if (selectedIdsArray.length === 0) return;

    if (selectedIdsArray.length > 1) {
      const members = state.elements.filter(
        el =>
          state.selectedIds.has(el.id) && canTransformElement(el, state.elementLocks, state.userId)
      );
      if (members.length === 0) return;
      const frame = unionFrame(members);
      if (!frame) return;
      const snapshot = new Map<string, DriplElement>();
      for (const el of members) snapshot.set(el.id, JSON.parse(JSON.stringify(el)));
      const startPos = this.deps.getCanvasCoordinates(e);
      const center = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };

      this.state.rotating = true;
      this.state.historyPushed = false;
      this.state.rotateInitialEl = null;
      this.state.rotateInitialEls = snapshot;
      this.state.rotateCenter = center;
      this.state.rotateStartAngle = Math.atan2(startPos.y - center.y, startPos.x - center.x);

      this.deps.store.setIsRotating(true);
      this.deps.store.setEditingElementId(null);
      this.deps.collab.lockElementsForGesture(snapshot.keys());

      const canvas = this.deps.containerRef?.current?.querySelector(
        'canvas[data-layer="interactive"]'
      ) as HTMLCanvasElement | null;
      if (canvas) canvas.setPointerCapture(e.pointerId);
      return;
    }

    const element = state.elements.find(el => el.id === selectedIdsArray[0]);
    if (!element || !canTransformElement(element, state.elementLocks, state.userId)) return;

    const frozenEl: DriplElement = JSON.parse(JSON.stringify(element));

    this.state.rotating = true;
    this.state.historyPushed = false;
    this.state.rotateInitialEl = frozenEl;

    this.deps.store.setIsRotating(true);
    this.deps.store.setEditingElementId(element.id);
    this.deps.collab.lockElementsForGesture([element.id]);

    const canvas = this.deps.containerRef?.current?.querySelector(
      'canvas[data-layer="interactive"]'
    ) as HTMLCanvasElement | null;
    if (canvas) canvas.setPointerCapture(e.pointerId);
  };

  resume(): void {
    this.disposed = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lifecycleVersion += 1;
    if (this.eraserFlushId !== null && this.deps.env.hasAnimationFrame()) {
      this.deps.env.cancelFrame(this.eraserFlushId);
    }
    this.eraserFlushId = null;
    this.eraserPending = [];
    this.clearGestureChanges();
    this.deps.store.setEraserPath([]);
    this.deps.collab.unlockGestureElements();
    this.viewListeners.clear();
  }
}
