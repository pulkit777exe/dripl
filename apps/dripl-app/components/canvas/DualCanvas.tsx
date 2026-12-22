'use client';

import React from 'react';
import StaticCanvas from './StaticCanvas';
import InteractiveCanvas from './InteractiveCanvas';
import { CanvasErrorBoundary } from './CanvasErrorBoundary';
import type { DriplElement, Point } from '@dripl/common';
import type { Viewport } from '@/utils/canvas-coordinates';
import type { CollaboratorCursor } from '@/renderer/interactiveScene';

interface DualCanvasProps {
  containerRef: React.RefObject<HTMLDivElement>;
  elements: DriplElement[];
  visibleElements?: readonly DriplElement[];
  selectedIds: Set<string>;
  draftElement: DriplElement | null;
  eraserPath: Point[];
  viewport: Viewport;
  theme?: 'light' | 'dark';
  onDoubleClick?: React.MouseEventHandler<HTMLCanvasElement>;
  onPointerDown?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLCanvasElement>) => void;
  cursorPosition?: Point | null;
  isDragging?: boolean;
  isResizing?: boolean;
  isDrawing?: boolean;
  marqueeSelection?: {
    start: Point;
    end: Point;
    active: boolean;
  } | null;
  gridEnabled?: boolean;
  gridSize?: number;
  collaborators?: CollaboratorCursor[];
  lockOwners?: ReadonlyMap<string, string>;
  localUserId?: string | null;
  hoveredBindingId?: string | null;
  startPointBindingId?: string | null;
  shouldCacheIgnoreZoom?: boolean;
  preservePointerSamples?: boolean;
  cursor?: string;
}

const DualCanvas: React.FC<DualCanvasProps> = ({
  containerRef,
  elements,
  visibleElements,
  selectedIds,
  draftElement,
  eraserPath,
  viewport,
  theme = 'dark',
  onDoubleClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  cursorPosition,
  isDragging,
  isResizing,
  isDrawing,
  marqueeSelection,
  gridEnabled = false,
  gridSize = 20,
  collaborators = [],
  lockOwners = new Map<string, string>(),
  localUserId = null,
  hoveredBindingId,
  startPointBindingId,
  shouldCacheIgnoreZoom = false,
  preservePointerSamples = false,
  cursor = 'default',
}) => {
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
      }}
    >
      <CanvasErrorBoundary name="StaticCanvas">
        <StaticCanvas
          containerRef={containerRef}
          elements={elements}
          visibleElements={visibleElements}
          viewport={viewport}
          gridEnabled={gridEnabled}
          gridSize={gridSize}
          theme={theme}
          shouldCacheIgnoreZoom={shouldCacheIgnoreZoom}
        />
      </CanvasErrorBoundary>

      <CanvasErrorBoundary name="InteractiveCanvas">
        <InteractiveCanvas
          containerRef={containerRef}
          elements={elements}
          selectedIds={selectedIds}
          draftElement={draftElement}
          eraserPath={eraserPath}
          viewport={viewport}
          theme={theme}
          onDoubleClick={onDoubleClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          cursorPosition={cursorPosition}
          isDragging={isDragging}
          isResizing={isResizing}
          isDrawing={isDrawing}
          marqueeSelection={marqueeSelection}
          collaborators={collaborators}
          lockOwners={lockOwners}
          localUserId={localUserId}
          hoveredBindingId={hoveredBindingId}
          startPointBindingId={startPointBindingId}
          preservePointerSamples={preservePointerSamples}
          cursor={cursor}
        />
      </CanvasErrorBoundary>
    </div>
  );
};

const areEqual = (prev: DualCanvasProps, next: DualCanvasProps): boolean => {
  return (
    prev.elements === next.elements &&
    prev.visibleElements === next.visibleElements &&
    prev.selectedIds === next.selectedIds &&
    prev.draftElement === next.draftElement &&
    prev.eraserPath === next.eraserPath &&
    prev.viewport === next.viewport &&
    prev.theme === next.theme &&
    prev.onDoubleClick === next.onDoubleClick &&
    prev.onPointerDown === next.onPointerDown &&
    prev.onPointerMove === next.onPointerMove &&
    prev.onPointerUp === next.onPointerUp &&
    prev.onPointerCancel === next.onPointerCancel &&
    prev.cursorPosition === next.cursorPosition &&
    prev.isDragging === next.isDragging &&
    prev.isResizing === next.isResizing &&
    prev.isDrawing === next.isDrawing &&
    prev.marqueeSelection === next.marqueeSelection &&
    prev.gridEnabled === next.gridEnabled &&
    prev.gridSize === next.gridSize &&
    prev.collaborators === next.collaborators &&
    prev.lockOwners === next.lockOwners &&
    prev.localUserId === next.localUserId &&
    prev.hoveredBindingId === next.hoveredBindingId &&
    prev.startPointBindingId === next.startPointBindingId &&
    prev.shouldCacheIgnoreZoom === next.shouldCacheIgnoreZoom &&
    prev.preservePointerSamples === next.preservePointerSamples &&
    prev.cursor === next.cursor
  );
};

export default React.memo(DualCanvas, areEqual);
