'use client';

import { useCallback } from 'react';
import { useCanvasStore, type ActiveTool } from '@/lib/store';
import { collectCascadeDeleteIds } from '@dripl/common/cascade-delete';
import { getParentFrameId } from '@dripl/common/frame-membership';
import { mutateElement } from '@dripl/element/mutateElement';
import type { DriplElement } from '@dripl/common';
import { findContainingFrame, isFullyContainedInFrame } from '@/lib/canvas/frame-membership';
import { getDefaultFontFamily } from '@/utils/fontPreferences';

interface UseCanvasActionsOptions {
  elements: DriplElement[];
}

/**
 * Canvas action callbacks (ActionManager-lite).
 *
 * Extracted verbatim from RoughCanvas: cascade-delete resolution, the tool
 * reversion rule, frame membership, and text-input commit. All store
 * writes go through `useCanvasStore.getState()` except the subscribed
 * rule inputs (`toolLocked`, `readOnly`, `textInput`, `activeTool`,
 * `currentStrokeColor`).
 */
export function useCanvasActions({ elements }: UseCanvasActionsOptions) {
  const toolLocked = useCanvasStore(state => state.toolLocked);
  const readOnly = useCanvasStore(state => state.readOnly);
  const textInput = useCanvasStore(state => state.textInput);
  const activeTool = useCanvasStore(state => state.activeTool);
  const currentStrokeColor = useCanvasStore(state => state.currentStrokeColor);

  const collectCascadeDeleteIdsCallback = useCallback(
    (seedIds: Iterable<string>): string[] => {
      return collectCascadeDeleteIds(seedIds, elements);
    },
    [elements]
  );

  const maybeRevertToSelectTool = useCallback(
    (completedTool: ActiveTool) => {
      if (toolLocked || completedTool === 'laser') return;
      // RULE: Tool Reversion
      useCanvasStore.getState().setActiveTool('select');
    },
    [toolLocked]
  );

  const applyFrameGrouping = useCallback((frameElement: DriplElement) => {
    const store = useCanvasStore.getState();
    if (store.readOnly || frameElement.type !== 'frame') return;

    const frameIds = new Set(
      store.elements
        .filter(element => element.type === 'frame' && !element.isDeleted)
        .map(element => element.id)
    );
    const memberIds = store.elements
      .filter(element => element.type !== 'frame' && !element.locked && !element.isDeleted)
      .filter(element => {
        const parentId = getParentFrameId(element);
        if (parentId && frameIds.has(parentId)) return false;
        return isFullyContainedInFrame(element, frameElement);
      })
      .map(element => element.id);

    if (memberIds.length === 0) return;

    const newMembers = new Set(memberIds);
    const nextElements = store.elements.map(element => {
      if (!newMembers.has(element.id)) return element;
      return mutateElement(element, { frameId: frameElement.id });
    });

    store.setElements(nextElements, { skipHistory: true });
    store.setSelectedIds(new Set([frameElement.id, ...memberIds]));
  }, []);

  const handleTextSubmit = useCallback(
    (text: string) => {
      const store = useCanvasStore.getState();
      if (store.readOnly) {
        store.setTextInput(null);
        return;
      }
      const input = store.textInput;
      if (!input || !text.trim()) {
        store.setTextInput(null);
        if (store.activeTool === 'text') {
          if (!store.toolLocked) store.setActiveTool('select');
        }
        return;
      }

      const lines = text.split('\n');
      const lineHeightFactor = 1.25;
      // Use a base fontSize for measurement; actual fontSize comes from element (if editing) or default
      const baseFontSize = input.existingElementId
        ? (elements.find(el => el.id === input.existingElementId)?.fontSize ?? 20)
        : 20;
      const lineHeight = baseFontSize * lineHeightFactor;
      const measuredWidth = Math.max(40, ...lines.map(line => line.length * (baseFontSize * 0.55)));
      const measuredHeight = Math.max(lineHeight, lines.length * lineHeight);

      if (input.existingElementId) {
        const existingElement = elements.find(el => el.id === input.existingElementId);
        store.updateElement(input.existingElementId, {
          text,
          width: measuredWidth,
          height: measuredHeight,
          // Re-measure and update fontSize/width/height based on new content while preserving user's font
          fontSize: existingElement?.fontSize ?? 20,
          fontFamily: existingElement?.fontFamily ?? getDefaultFontFamily(),
        } as Partial<DriplElement>);
        store.setTextInput(null);
        if (store.activeTool === 'text') {
          if (!store.toolLocked) store.setActiveTool('select');
        }
        return;
      }

      const textElement: DriplElement = {
        id: input.id,
        type: 'text',
        x: input.x,
        y: input.y,
        width: measuredWidth,
        height: measuredHeight,
        strokeColor: store.currentStrokeColor,
        backgroundColor: 'transparent',
        strokeWidth: 1,
        opacity: 1,
        text,
        fontSize: baseFontSize,
        fontFamily: getDefaultFontFamily(),
      };

      const frame = findContainingFrame(store.elements, textElement);
      store.addElement(frame ? { ...textElement, frameId: frame.id } : textElement);
      store.setTextInput(null);
      if (store.activeTool === 'text') {
        if (!store.toolLocked) store.setActiveTool('select');
      }
    },
    [elements]
  );

  return {
    collectCascadeDeleteIdsCallback,
    maybeRevertToSelectTool,
    applyFrameGrouping,
    handleTextSubmit,
    // Rule inputs, re-exposed so the orchestrator keeps a single subscription point.
    toolLocked,
    readOnly,
    textInput,
    activeTool,
    currentStrokeColor,
  };
}
