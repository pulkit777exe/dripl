'use client';

import { useEffect } from 'react';
import { useShallow } from 'zustand/shallow';
import { canTransformElement } from '@/lib/store/selection';
import { useCanvasStore } from '@/lib/store';
import type { ActiveTool } from '@/lib/store';
import { DEFAULT_ZOOM_SETTINGS } from '@/utils/zoomUtils';
import { createConnectedNode } from '@/lib/canvas/flowchart-actions';
import { connectedElementInDirection, navigateToElement } from '@/lib/canvas/link';
import { handleDoubleClick } from '@/lib/canvas/double-click';
import { resolveKeybinding } from '@/lib/canvas/keybindings';

interface InteractionRef {
  current: { isSpacePressed: boolean };
}

interface LastToolRef {
  current: string | null;
}

interface UseCanvasKeyboardOptions {
  interactionRef: InteractionRef;
  lastToolBeforeSpaceRef: LastToolRef;
  activeTool: ActiveTool;
  readOnly: boolean;
  setTextInput: (
    state: { x: number; y: number; id: string; value?: string; existingElementId?: string } | null
  ) => void;
  setDrawingState: (next: boolean) => void;
  cancelDrawing: () => void;
  cancelActiveGesture: () => boolean;
  collectCascadeDeleteIds: (ids: Set<string>) => string[];
  copySelectedToClipboard: () => Promise<void>;
  duplicateSelection: () => void;
  findOnCanvas: (query: string) => number;
  fitAllToScreen: () => void;
  copyElementStyle: () => boolean;
  pasteElementStyle: () => boolean;
  controller?: {
    setSpacePressed: (pressed: boolean) => void;
    finishLinearPath?: () => boolean;
    removeLinearVertex?: () => boolean;
  } | null;
}

export function useCanvasKeyboard({
  interactionRef,
  lastToolBeforeSpaceRef,
  activeTool,
  readOnly,
  setTextInput,
  setDrawingState,
  cancelDrawing,
  cancelActiveGesture,
  collectCascadeDeleteIds,
  copySelectedToClipboard,
  duplicateSelection,
  fitAllToScreen,
  copyElementStyle,
  pasteElementStyle,
  controller,
}: UseCanvasKeyboardOptions) {
  const store = useCanvasStore(
    useShallow(state => ({
      setActiveTool: state.setActiveTool,
      undo: state.undo,
      redo: state.redo,
      setSelectedIds: state.setSelectedIds,
      deleteElements: state.deleteElements,
      clearSelection: state.clearSelection,
      setGridEnabled: state.setGridEnabled,
      setPan: state.setPan,
      setZoom: state.setZoom,
      bringForward: state.bringForward,
      bringToFront: state.bringToFront,
      sendBackward: state.sendBackward,
      sendToBack: state.sendToBack,
      groupElements: state.groupElements,
      ungroupElements: state.ungroupElements,
      translateElements: state.translateElements,
    }))
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.canvas-dialog-content[aria-modal="true"]'))
        return;
      const target = e.target as HTMLElement;
      const isInteractiveControl =
        target instanceof HTMLElement &&
        (target.matches('button, a, select, [role="button"], [role="checkbox"], [role="radio"]') ||
          target.closest(
            'button, a, select, [role="button"], [role="checkbox"], [role="radio"]'
          ) !== null);
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        (target instanceof HTMLElement && target.closest('[role="dialog"]')) ||
        (isInteractiveControl && e.key !== 'Escape')
      )
        return;

      const isMac = navigator.platform.toUpperCase().includes('MAC');
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();

      if (e.code === 'Space') {
        if (controller) controller.setSpacePressed(true);
        else interactionRef.current.isSpacePressed = true;
        e.preventDefault();
      }

      if (
        cmdOrCtrl &&
        !e.altKey &&
        !e.shiftKey &&
        !readOnly &&
        (key === 'arrowleft' || key === 'arrowright' || key === 'arrowup' || key === 'arrowdown')
      ) {
        const state = useCanvasStore.getState();
        const id = state.selectedIds.size === 1 ? [...state.selectedIds][0] : undefined;
        if (id && !e.repeat && createConnectedNode(id, key)) {
          e.preventDefault();
          return;
        }
      }

      if (
        e.altKey &&
        !cmdOrCtrl &&
        !e.shiftKey &&
        (key === 'arrowleft' || key === 'arrowright' || key === 'arrowup' || key === 'arrowdown')
      ) {
        const state = useCanvasStore.getState();
        const source =
          state.selectedIds.size === 1
            ? state.elementsById.get([...state.selectedIds][0]!)
            : undefined;
        if (source) {
          e.preventDefault();
          const id = connectedElementInDirection(state.elements, source, key);
          if (id) navigateToElement(id);
          return;
        }
      }

      if (!readOnly && key === 'enter' && controller?.finishLinearPath?.()) {
        e.preventDefault();
        return;
      }
      if (
        !readOnly &&
        (key === 'backspace' || key === 'delete') &&
        controller?.removeLinearVertex?.()
      ) {
        e.preventDefault();
        return;
      }
      if (!readOnly && !cmdOrCtrl && !e.altKey && !e.shiftKey && key === 'enter') {
        const state = useCanvasStore.getState();
        const id = state.selectedIds.size === 1 ? [...state.selectedIds][0] : undefined;
        const element = id ? state.elementsById.get(id) : undefined;
        if (
          element &&
          handleDoubleClick({ x: element.x, y: element.y }, state.elements, {
            getElementAtPosition: () => element,
            setTextInput: state.setTextInput,
            canEdit: item => canTransformElement(item, state.elementLocks, state.userId),
          })
        ) {
          e.preventDefault();
          return;
        }
      }

      const resolved = resolveKeybinding({
        key,
        cmdOrCtrl,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        readOnly,
        hasSelection: useCanvasStore.getState().selectedIds.size > 0,
      });
      if (!resolved || resolved.action.kind === 'paste') return;
      if (resolved.preventDefault) e.preventDefault();

      switch (resolved.action.kind) {
        case 'tool':
          if (useCanvasStore.getState().isDrawing) cancelActiveGesture();
          store.setActiveTool(resolved.action.tool);
          return;
        case 'zoom-in':
          store.setZoom(
            Math.min(
              DEFAULT_ZOOM_SETTINGS.maxZoom,
              useCanvasStore.getState().zoom * DEFAULT_ZOOM_SETTINGS.zoomFactor
            )
          );
          return;
        case 'zoom-out':
          store.setZoom(
            Math.max(
              DEFAULT_ZOOM_SETTINGS.minZoom,
              useCanvasStore.getState().zoom / DEFAULT_ZOOM_SETTINGS.zoomFactor
            )
          );
          return;
        case 'reset-view':
          store.setZoom(1);
          store.setPan(0, 0);
          return;
        case 'undo':
          store.undo();
          return;
        case 'redo':
          store.redo();
          return;
        case 'select-all': {
          const state = useCanvasStore.getState();
          store.setSelectedIds(
            new Set(
              state.elements
                .filter(element => canTransformElement(element, state.elementLocks, state.userId))
                .map(element => element.id)
            )
          );
          return;
        }
        case 'find':
          window.dispatchEvent(new CustomEvent('dripl:find-on-canvas'));
          return;
        case 'copy':
          void copySelectedToClipboard();
          return;
        case 'duplicate':
          duplicateSelection();
          return;
        case 'toggle-grid':
          store.setGridEnabled(!useCanvasStore.getState().gridEnabled);
          return;
        case 'group':
        case 'ungroup': {
          const ids = Array.from(useCanvasStore.getState().selectedIds);
          if (resolved.action.kind === 'group') store.groupElements(ids);
          else store.ungroupElements(ids);
          return;
        }
        case 'fit':
          fitAllToScreen();
          return;
        case 'send-backward':
        case 'send-to-back':
        case 'bring-forward':
        case 'bring-to-front': {
          const ids = Array.from(useCanvasStore.getState().selectedIds);
          if (resolved.action.kind === 'send-backward') store.sendBackward(ids);
          else if (resolved.action.kind === 'send-to-back') store.sendToBack(ids);
          else if (resolved.action.kind === 'bring-forward') store.bringForward(ids);
          else store.bringToFront(ids);
          return;
        }
        case 'delete-selection': {
          const { selectedIds: ids } = useCanvasStore.getState();
          const idsArr = collectCascadeDeleteIds(ids);
          store.deleteElements(idsArr);
          store.clearSelection();
          return;
        }
        case 'escape': {
          const gestureArmed = cancelActiveGesture();
          if (!gestureArmed) store.clearSelection();
          setTextInput(null);
          cancelDrawing();
          setDrawingState(false);
          return;
        }
        case 'nudge': {
          const ids = Array.from(useCanvasStore.getState().selectedIds);
          store.translateElements(ids, resolved.action.dx, resolved.action.dy);
          return;
        }
        case 'copy-style':
          copyElementStyle();
          return;
        case 'paste-style':
          pasteElementStyle();
          return;
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (controller) controller.setSpacePressed(false);
        else interactionRef.current.isSpacePressed = false;
        if (
          activeTool === 'hand' &&
          lastToolBeforeSpaceRef.current &&
          lastToolBeforeSpaceRef.current !== 'hand'
        ) {
          store.setActiveTool(lastToolBeforeSpaceRef.current as ActiveTool);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown as EventListener);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown as EventListener);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    activeTool,
    readOnly,
    interactionRef,
    lastToolBeforeSpaceRef,
    store,
    setTextInput,
    setDrawingState,
    cancelDrawing,
    cancelActiveGesture,
    collectCascadeDeleteIds,
    copySelectedToClipboard,
    duplicateSelection,
    fitAllToScreen,
    controller,
  ]);
}
