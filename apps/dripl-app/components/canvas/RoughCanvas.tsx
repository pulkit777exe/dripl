'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/shallow';
import { selectEraserCursorPosition, useCanvasStore } from '@/lib/store';
import { getOrCreateCollaboratorName } from '@/utils/username';
import { useAuth } from '@/app/context/AuthContext';
import { CanvasSearch } from './CanvasSearch';
import { CanvasLayerUI } from './CanvasLayerUI';
import { PasteChartModal } from './PasteChartModal';
import { Viewport } from '@/utils/canvas-coordinates';
import { useDrawingTools } from '@/hooks/useDrawingTools';
import { perfMark, perfMeasure } from '@/utils/performance';
import { useCanvasViewport } from '@/hooks/canvas/useCanvasViewport';
import { useSpatialIndex } from '@/hooks/canvas/useSpatialIndex';
import { useCanvasClipboard } from '@/hooks/canvas/useCanvasClipboard';
import { useCanvasPointerEvents } from '@/hooks/canvas/useCanvasPointerEvents';
import { useCanvasKeyboard } from '@/hooks/canvas/useCanvasKeyboard';
import { useCanvasWheel } from '@/hooks/canvas/useCanvasWheel';
import { useHitTesting } from '@/hooks/canvas/useHitTesting';
import { useCanvasSync } from '@/hooks/canvas/useCanvasSync';
import { useContainerSize } from '@/hooks/canvas/useContainerSize';
import { useCanvasCoordinates } from '@/hooks/canvas/useCanvasCoordinates';
import { useCanvasActions } from '@/hooks/canvas/useCanvasActions';
import { useContextMenu } from '@/hooks/canvas/useContextMenu';
import { useStyleTransfer } from '@/hooks/canvas/useStyleTransfer';
import { elementIdFromPageUrl } from '@/lib/canvas/link';
import { resolveCanvasBackground } from '@/lib/canvas/background';

interface CanvasProps {
  roomSlug: string | null;
  theme: 'light' | 'dark';
  shareToken?: string | null;
  preserveEncryptedBootstrap?: boolean;
  isLocalCanvas?: boolean;
}

export default function RoughCanvas({
  roomSlug,
  theme,
  shareToken = null,
  preserveEncryptedBootstrap = false,
  isLocalCanvas = false,
}: CanvasProps) {
  perfMark('RoughCanvas:render:start');
  const { containerRef, containerReady, containerSize, setContainerRef } = useContainerSize();

  const { user } = useAuth();
  const [userName, setUserName] = useState<string | null>(
    () => user?.name?.trim() || getOrCreateCollaboratorName()
  );

  const isDrawing = useCanvasStore(s => s.isDrawing);
  const isDragging = useCanvasStore(s => s.isDragging);
  const isResizing = useCanvasStore(s => s.isResizing);
  const textInput = useCanvasStore(s => s.textInput);
  const eraserPath = useCanvasStore(state => state.eraserPath);
  const cursorPosition = useCanvasStore(selectEraserCursorPosition);
  const marqueeSelection = useCanvasStore(state => state.marqueeSelection);

  const setDrawingState = useCallback((next: boolean) => {
    useCanvasStore.getState().setIsDrawing(next);
  }, []);

  const { startDrawing, updateDrawing, finishDrawing, cancelDrawing } = useDrawingTools();

  const elements = useCanvasStore(useShallow(state => state.elements));
  const draftElement = useCanvasStore(state => state.draftElement);
  const activeTool = useCanvasStore(state => state.activeTool);
  const selectedIds = useCanvasStore(useShallow(state => state.selectedIds));
  const readOnly = useCanvasStore(state => state.readOnly);
  const gridEnabled = useCanvasStore(state => state.gridEnabled);
  const gridSize = useCanvasStore(state => state.gridSize);
  const canvasBackground = useCanvasStore(state => state.canvasBackground);
  const elementLocks = useCanvasStore(state => state.elementLocks);
  const userId = useCanvasStore(state => state.userId);
  const shouldCacheIgnoreZoom = useCanvasStore(state => state.shouldCacheIgnoreZoom);

  const addElement = useCanvasStore(state => state.addElement);
  const updateElement = useCanvasStore(state => state.updateElement);
  const updateElementTransient = useCanvasStore(state => state.updateElementTransient);
  const updateElementsTransient = useCanvasStore(state => state.updateElementsTransient);
  const deleteElements = useCanvasStore(state => state.deleteElements);
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const clearSelection = useCanvasStore(state => state.clearSelection);
  const setEditingElementId = useCanvasStore(state => state.setEditingElementId);
  const bringToFront = useCanvasStore(state => state.bringToFront);
  const sendToBack = useCanvasStore(state => state.sendToBack);
  const pushHistory = useCanvasStore(state => state.pushHistory);

  const zoom = useCanvasStore(state => state.zoom);
  const panX = useCanvasStore(state => state.panX);
  const panY = useCanvasStore(state => state.panY);

  const {
    lockElementsForGesture,
    unlockGestureElements,
    collaborators,
    broadcastCursor,
    unlockElement,
    isConnected,
    connectionMessage,
  } = useCanvasSync({
    roomSlug,
    shareToken,
    preserveEncryptedBootstrap,
    displayName: userName,
    elements,
  });

  useEffect(() => {
    const stored = getOrCreateCollaboratorName();
    setUserName(stored);
  }, []);

  const handleNameSubmit = (name: string) => {
    setUserName(name);
    localStorage.setItem('dripl_username', name);
  };

  const viewport: Viewport = useMemo(
    () => ({
      x: panX,
      y: panY,
      width: containerSize.width,
      height: containerSize.height,
      zoom,
    }),
    [panX, panY, containerSize.width, containerSize.height, zoom]
  );

  const { fitAllToScreen, fitElementsToScreen } = useCanvasViewport(containerRef);
  const handledDeepLink = useRef<string | null>(null);
  const [deepLinkId, setDeepLinkId] = useState<string | null>(null);
  useEffect(() => {
    const read = () => {
      handledDeepLink.current = null;
      setDeepLinkId(elementIdFromPageUrl(window.location.href));
    };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [roomSlug]);
  useEffect(() => {
    if (!containerReady || !deepLinkId || handledDeepLink.current === deepLinkId) return;
    const target = elements.find(element => element.id === deepLinkId && !element.isDeleted);
    if (!target) return;
    handledDeepLink.current = deepLinkId;
    const store = useCanvasStore.getState();
    store.setSelectedIds(new Set([target.id]));
    store.setActiveTool('select');
    fitElementsToScreen([target.id]);
  }, [containerReady, elements, deepLinkId, fitElementsToScreen]);

  useEffect(() => {
    const handler = (e: Event) => {
      const customEvent = e as CustomEvent<{ elementIds: string[] }>;
      if (customEvent.detail?.elementIds?.length) {
        fitElementsToScreen(customEvent.detail.elementIds);
      }
    };
    const navigate = (event: Event) => {
      const id = (event as CustomEvent<{ id: string }>).detail?.id;
      if (!id) return;
      const store = useCanvasStore.getState();
      const target = store.elementsById.get(id);
      if (!target || target.isDeleted) return;
      store.setSelectedIds(new Set([id]));
      store.setActiveTool('select');
      fitElementsToScreen([id]);
    };
    window.addEventListener('dripl:fit-elements', handler);
    window.addEventListener('dripl:navigate-element', navigate);
    return () => {
      window.removeEventListener('dripl:fit-elements', handler);
      window.removeEventListener('dripl:navigate-element', navigate);
    };
  }, [fitElementsToScreen]);

  const {
    duplicateSelection,
    copySelectedToClipboard,
    pasteFromClipboard,
    findOnCanvas,
    pendingChart,
    closeChart,
    insertChart,
  } = useCanvasClipboard();

  const { spatialIndex, visibleElements } = useSpatialIndex(elements, viewport);

  const { getCanvasCoordinates, snapPointToGrid } = useCanvasCoordinates({
    containerRef,
    viewport,
    gridEnabled,
    gridSize,
  });

  const { getElementAtPosition, getElementsAtPosition } = useHitTesting(spatialIndex);

  const {
    collectCascadeDeleteIdsCallback,
    maybeRevertToSelectTool,
    applyFrameGrouping,
    handleTextSubmit,
  } = useCanvasActions({ elements });

  const { copyElementStyle, pasteElementStyle } = useStyleTransfer();

  const {
    interactionRef,
    lastToolBeforeSpaceRef,
    hoveredBindingId,
    startPointBindingId,
    handleDragOver,
    handleDrop: hookHandleDrop,
    snapGuides,
    eraserCandidates,
    handleDoubleClick,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    cancelActiveGesture,
    controller: interactionController,
  } = useCanvasPointerEvents({
    readOnly,
    containerRef,
    getCanvasCoordinates,
    snapPointToGrid,
    broadcastCursor,
    addElement,
    getElementAtPosition,
    getElementsAtPosition,
    updateElementTransient,
    updateElementsTransient,
    updateElement,
    pushHistory,
    lockElementsForGesture,
    unlockElement,
    unlockGestureElements,
    setEditingElementId,
    startDrawing,
    updateDrawing,
    setDrawingState,
    maybeRevertToSelectTool,
    finishDrawing,
    cancelDrawing,
    applyFrameGrouping,
    spatialIndex,
  });

  const handleResizeStart = interactionController.beginResize;
  const handleRotateStart = interactionController.beginRotate;

  const { contextMenuState, setContextMenuState, openContextMenu, openContextMenuAt } =
    useContextMenu({
      readOnly,
      viewport,
      getElementAtPosition,
      selectedIds,
      setSelectedIds,
    });

  useCanvasKeyboard({
    interactionRef,
    lastToolBeforeSpaceRef,
    activeTool,
    readOnly,
    cancelActiveGesture,
    setTextInput: useCanvasStore.getState().setTextInput as (
      state: { x: number; y: number; id: string; value?: string; existingElementId?: string } | null
    ) => void,
    setDrawingState,
    cancelDrawing,
    collectCascadeDeleteIds: collectCascadeDeleteIdsCallback,
    copySelectedToClipboard,
    duplicateSelection,
    findOnCanvas,
    fitAllToScreen,
    copyElementStyle,
    pasteElementStyle,
    controller: interactionController,
  });

  useCanvasWheel({ containerRef, containerReady });

  const collaboratorCursors = collaborators;
  const isPanning = useCanvasStore(state => state.isPanning);
  const canvasCursor = useMemo(() => {
    if (isPanning) return 'grabbing';
    switch (activeTool) {
      case 'hand':
        return 'grab';
      case 'text':
        return 'text';
      case 'eraser':
        return 'none';
      case 'laser':
        return 'crosshair';
      case 'select':
        return 'default';
      default:
        return 'crosshair';
    }
  }, [activeTool, isPanning]);
  const primarySelectedElement = useMemo(
    () =>
      selectedIds.size > 0
        ? (elements.find(element => element.type === 'frame' && selectedIds.has(element.id)) ??
          elements.find(element => selectedIds.has(element.id)) ??
          null)
        : null,
    [elements, selectedIds]
  );

  perfMark('RoughCanvas:render:end');
  perfMeasure('RoughCanvas:render', 'RoughCanvas:render:start', 'RoughCanvas:render:end');

  const deleteSelection = () => {
    const ids = collectCascadeDeleteIdsCallback(Array.from(useCanvasStore.getState().selectedIds));
    deleteElements(ids);
    clearSelection();
  };

  return (
    <>
      <CanvasLayerUI
        scene={{ elements, visibleElements, selectedIds, draftElement, eraserPath }}
        view={{
          viewport,
          theme,
          backgroundColor: canvasBackground
            ? resolveCanvasBackground(canvasBackground, theme)
            : 'var(--color-canvas-bg)',
          gridEnabled,
          gridSize,
          shouldCacheIgnoreZoom,
          canvasCursor,
          activeTool,
        }}
        interaction={{
          isDrawing,
          isDragging,
          isResizing,
          marqueeSelection,
          cursorPosition,
          snapGuides,
          eraserCandidates,
          hoveredBindingId,
          startPointBindingId,
          textInput,
        }}
        collaboration={{
          roomSlug,
          isLocalCanvas,
          collaborators: collaboratorCursors,
          elementLocks,
          userId,
          userName,
          isConnected,
          connectionMessage,
          readOnly,
        }}
        ui={{
          containerRef: containerRef as React.RefObject<HTMLDivElement>,
          containerReady,
          contextMenuState,
          primarySelectedElement,
        }}
        handlers={{
          setContainerRef,
          onDragOver: handleDragOver,
          onDrop: hookHandleDrop,
          onContextMenu: openContextMenu,
          onLongPress: (x, y) => {
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect) return;
            cancelActiveGesture();
            openContextMenuAt(x, y, rect);
          },
          onDoubleClick: handleDoubleClick,
          onPointerDown: handlePointerDown,
          onPointerMove: handlePointerMove,
          onPointerUp: handlePointerUp,
          onPointerCancel: handlePointerCancel,
          onResizeStart: handleResizeStart,
          onRotateStart: handleRotateStart,
          onTextSubmit: handleTextSubmit,
          onNameSubmit: handleNameSubmit,
          onUpdateElement: element => updateElement(element.id, element),
          onDuplicate: duplicateSelection,
          onDelete: deleteSelection,
          onBringToFront: () => bringToFront(Array.from(useCanvasStore.getState().selectedIds)),
          onSendToBack: () => sendToBack(Array.from(useCanvasStore.getState().selectedIds)),
          onCopy: () => void copySelectedToClipboard(),
          onPaste: () =>
            void pasteFromClipboard(
              contextMenuState
                ? { x: (contextMenuState.x - panX) / zoom, y: (contextMenuState.y - panY) / zoom }
                : undefined
            ),
          onCopyStyle: copyElementStyle,
          onPasteStyle: pasteElementStyle,
          onCloseContextMenu: () => setContextMenuState(null),
        }}
      />
      <CanvasSearch fitElements={fitElementsToScreen} />
      {pendingChart && !readOnly && (
        <PasteChartModal data={pendingChart.data} onClose={closeChart} onInsert={insertChart} />
      )}
    </>
  );
}
