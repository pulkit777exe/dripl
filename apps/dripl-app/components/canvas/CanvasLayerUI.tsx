'use client';

import { lazy, Suspense, useState, useRef, useEffect } from 'react';
import type React from 'react';
import { getElementBounds } from '@dripl/math/intersection';
import type { SnapGuide } from '@/lib/canvas/object-snap';
import type { DriplElement, Point } from '@dripl/common';
import type { CollaboratorCursor } from '@/renderer/interactiveScene';
import type { CanvasTextInput, ActiveTool } from '@/lib/store';
import type { ContextMenuState } from '@/hooks/canvas/useContextMenu';
import type { ResizeHandle } from './SelectionOverlay';
import { MemoizedSelectionOverlay } from './SelectionOverlay';
import { MemoizedRemoteCursors } from './RemoteCursors';
import { LaserCanvas } from './LaserCanvas';
import DualCanvas from './DualCanvas';
import {
  CanvasContextMenuHost,
  ConnectionStatusBanner,
  EraserCursorRing,
  TextInputOverlay,
} from './CanvasOverlays';

const PropertiesPanel = lazy(() =>
  import('./PropertiesPanel').then(m => ({ default: m.PropertiesPanel }))
);
const NameInputModal = lazy(() =>
  import('./NameInputModal').then(m => ({ default: m.NameInputModal }))
);
const WelcomeScreen = lazy(() =>
  import('./WelcomeScreen').then(m => ({ default: m.WelcomeScreen }))
);

export interface CanvasLayerUIScene {
  elements: DriplElement[];
  visibleElements: readonly DriplElement[];
  selectedIds: Set<string>;
  draftElement: DriplElement | null;
  eraserPath: Point[];
}

export interface CanvasLayerUIView {
  viewport: { x: number; y: number; width: number; height: number; zoom: number };
  theme: 'light' | 'dark';
  backgroundColor: string;
  gridEnabled: boolean;
  gridSize: number;
  shouldCacheIgnoreZoom: boolean;
  canvasCursor: string;
  activeTool: ActiveTool;
}

export interface CanvasLayerUIInteraction {
  isDrawing: boolean;
  isDragging: boolean;
  isResizing: boolean;
  marqueeSelection: { start: Point; end: Point; active: boolean } | null;
  cursorPosition: Point | null;
  snapGuides?: SnapGuide[];
  eraserCandidates?: string[];
  hoveredBindingId: string | null;
  startPointBindingId: string | null;
  textInput: CanvasTextInput | null;
}

export interface CanvasLayerUICollaboration {
  roomSlug: string | null;
  isLocalCanvas: boolean;
  collaborators: CollaboratorCursor[];
  elementLocks: ReadonlyMap<string, string>;
  userId: string | null;
  userName: string | null;
  isConnected: boolean;
  connectionMessage: string;
  readOnly: boolean;
}

export interface CanvasLayerUIChrome {
  containerRef: React.RefObject<HTMLDivElement>;
  containerReady: boolean;
  contextMenuState: ContextMenuState | null;
  primarySelectedElement: DriplElement | null;
}

export interface CanvasLayerUIHandlers {
  setContainerRef: (element: HTMLDivElement | null) => void;
  onDragOver: React.DragEventHandler<HTMLDivElement>;
  onDrop: React.DragEventHandler<HTMLDivElement>;
  onContextMenu: React.MouseEventHandler<HTMLDivElement>;
  onLongPress?: (x: number, y: number) => void;
  onDoubleClick?: React.MouseEventHandler<HTMLCanvasElement>;
  onPointerDown: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerMove: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerUp: React.PointerEventHandler<HTMLCanvasElement>;
  onPointerCancel: React.PointerEventHandler<HTMLCanvasElement>;
  onResizeStart: (handle: ResizeHandle, event: React.PointerEvent) => void;
  onRotateStart: (event: React.PointerEvent) => void;
  onTextSubmit: (text: string) => void;
  onNameSubmit: (name: string) => void;
  onUpdateElement: (element: DriplElement) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onCopyStyle: () => void;
  onPasteStyle: () => void;
  onCloseContextMenu: () => void;
}

export interface CanvasLayerUIProps {
  scene: CanvasLayerUIScene;
  view: CanvasLayerUIView;
  interaction: CanvasLayerUIInteraction;
  collaboration: CanvasLayerUICollaboration;
  ui: CanvasLayerUIChrome;
  handlers: CanvasLayerUIHandlers;
}

export function CanvasLayerUI({
  scene,
  view,
  interaction,
  collaboration,
  ui,
  handlers,
}: CanvasLayerUIProps) {
  const { elements, visibleElements, selectedIds, draftElement, eraserPath } = scene;
  const {
    viewport,
    theme,
    backgroundColor,
    gridEnabled,
    gridSize,
    shouldCacheIgnoreZoom,
    canvasCursor,
    activeTool,
  } = view;
  const {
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
  } = interaction;
  const {
    roomSlug,
    isLocalCanvas,
    collaborators,
    elementLocks,
    userId,
    userName,
    isConnected,
    connectionMessage,
    readOnly,
  } = collaboration;
  const { containerRef, containerReady, contextMenuState, primarySelectedElement } = ui;
  const {
    setContainerRef,
    onDragOver,
    onDrop,
    onContextMenu,
    onLongPress,
    onDoubleClick,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onResizeStart,
    onRotateStart,
    onTextSubmit,
    onNameSubmit,
    onUpdateElement,
    onDuplicate,
    onDelete,
    onBringToFront,
    onSendToBack,
    onCopy,
    onPaste,
    onCopyStyle,
    onPasteStyle,
    onCloseContextMenu,
  } = handlers;
  const [welcomeScreenDismissed, setWelcomeScreenDismissed] = useState(false);

  const press = useRef<{
    id: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const clearPress = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(
    () => () => {
      if (press.current) clearTimeout(press.current.timer);
    },
    []
  );
  return (
    <div
      ref={setContainerRef}
      className="canvas-surface relative w-full h-full"
      role="application"
      aria-label="Dripl drawing canvas"
      aria-describedby="dripl-canvas-instructions"
      tabIndex={0}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onContextMenu={onContextMenu}
      onPointerDownCapture={event => {
        if (press.current) {
          clearPress();
          return;
        }
        if (
          readOnly ||
          activeTool !== 'select' ||
          event.pointerType !== 'touch' ||
          !(event.target instanceof HTMLCanvasElement) ||
          !onLongPress
        )
          return;
        const { pointerId: id, clientX: x, clientY: y } = event;
        press.current = {
          id,
          x,
          y,
          timer: setTimeout(() => {
            press.current = null;
            onLongPress(x, y);
          }, 550),
        };
      }}
      onPointerMoveCapture={event => {
        const active = press.current;
        if (
          active &&
          (active.id !== event.pointerId ||
            Math.hypot(event.clientX - active.x, event.clientY - active.y) > 8)
        )
          clearPress();
      }}
      onPointerUpCapture={clearPress}
      onPointerCancelCapture={clearPress}
      style={{ backgroundColor }}
    >
      <p id="dripl-canvas-instructions" className="sr-only">
        Drawing canvas. Choose a tool from the toolbar. Press V for selection, R for a rectangle, or
        H for the hand tool. Hold Space to pan temporarily and press Escape to cancel the current
        gesture.
      </p>
      <ConnectionStatusBanner {...{ roomSlug, isConnected, connectionMessage, readOnly }} />
      {containerReady && (
        <DualCanvas
          {...{
            containerRef,
            elements,
            visibleElements,
            selectedIds,
            draftElement,
            eraserPath,
            viewport,
            theme,
            gridEnabled,
            gridSize,
            collaborators,
            lockOwners: elementLocks,
            localUserId: userId,
            hoveredBindingId,
            startPointBindingId,
            shouldCacheIgnoreZoom,
            isDrawing,
            isDragging,
            isResizing,
            marqueeSelection,
            cursorPosition,
            cursor: canvasCursor,
          }}
          onDoubleClick={onDoubleClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          preservePointerSamples={
            isDrawing && (activeTool === 'freedraw' || activeTool === 'eraser')
          }
        />
      )}
      <LaserCanvas />
      {!readOnly && (
        <MemoizedSelectionOverlay
          zoom={viewport.zoom}
          panX={viewport.x}
          panY={viewport.y}
          {...{ elements, selectedIds, marqueeSelection }}
          onResizeStart={onResizeStart}
          onRotateStart={onRotateStart}
        />
      )}
      <MemoizedRemoteCursors />
      {isLocalCanvas && elements.length === 0 && !welcomeScreenDismissed && (
        <Suspense fallback={null}>
          <WelcomeScreen onClose={() => setWelcomeScreenDismissed(true)} />
        </Suspense>
      )}
      {!userName && roomSlug !== null && (
        <Suspense fallback={null}>
          <NameInputModal onSubmit={onNameSubmit} />
        </Suspense>
      )}
      {activeTool === 'select' && selectedIds.size > 0 && !readOnly && (
        <div className="absolute top-32 left-4 z-20 max-h-[calc(100dvh-14rem)] overflow-y-auto overscroll-contain lg:top-20 lg:max-h-[calc(100dvh-9rem)]">
          <Suspense fallback={null}>
            <PropertiesPanel
              selectedElement={primarySelectedElement}
              onUpdateElement={onUpdateElement}
              onDuplicateElement={onDuplicate}
              onDeleteElement={onDelete}
            />
          </Suspense>
        </div>
      )}
      <TextInputOverlay
        textInput={textInput}
        readOnly={readOnly}
        zoom={viewport.zoom}
        panX={viewport.x}
        panY={viewport.y}
        onSubmit={onTextSubmit}
      />
      <EraserCursorRing
        activeTool={activeTool}
        cursorPosition={cursorPosition}
        zoom={viewport.zoom}
        panX={viewport.x}
        panY={viewport.y}
      />
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden="true">
        {snapGuides?.map((guide, index) => (
          <div
            key={index}
            style={
              guide.axis === 'x'
                ? {
                    position: 'absolute',
                    left: guide.at * viewport.zoom + viewport.x,
                    top: guide.from * viewport.zoom + viewport.y,
                    height: (guide.to - guide.from) * viewport.zoom,
                    borderLeft: '1px dashed var(--color-primary)',
                  }
                : {
                    position: 'absolute',
                    top: guide.at * viewport.zoom + viewport.y,
                    left: guide.from * viewport.zoom + viewport.x,
                    width: (guide.to - guide.from) * viewport.zoom,
                    borderTop: '1px dashed var(--color-primary)',
                  }
            }
          />
        ))}
        {eraserCandidates?.map(id => {
          const element = elements.find(item => item.id === id);
          if (!element) return null;
          const bounds = getElementBounds(element);
          return (
            <div
              key={id}
              style={{
                position: 'absolute',
                left: bounds.x * viewport.zoom + viewport.x,
                top: bounds.y * viewport.zoom + viewport.y,
                width: bounds.width * viewport.zoom,
                height: bounds.height * viewport.zoom,
                background: 'var(--color-primary)',
                opacity: 0.15,
                border: '1px dashed var(--color-primary)',
              }}
            />
          );
        })}
      </div>
      <CanvasContextMenuHost
        contextMenuState={contextMenuState}
        readOnly={readOnly}
        elements={elements}
        onClose={onCloseContextMenu}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        onBringToFront={onBringToFront}
        onSendToBack={onSendToBack}
        onCopy={onCopy}
        onPaste={onPaste}
        onCopyStyle={onCopyStyle}
        onPasteStyle={onPasteStyle}
      />
    </div>
  );
}
