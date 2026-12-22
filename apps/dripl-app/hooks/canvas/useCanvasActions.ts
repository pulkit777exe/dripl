'use client';

import { useCallback } from 'react';
import { useCanvasStore, type ActiveTool } from '@/lib/store';
import { collectCascadeDeleteIds } from '@dripl/common/cascade-delete';
import { getParentFrameId } from '@dripl/common/frame-membership';
import { mutateElement } from '@dripl/element/mutateElement';
import { updateArrowLabelPosition, updateBoundTextPosition } from '@/utils/textBindingUtils';
import { canTransformElement } from '@/lib/store/selection';
import {
  MAX_SCENE_ELEMENTS,
  type TextElement,
  type LinearElement,
  type DriplElement,
} from '@dripl/common';
import { findContainingFrame, isFullyContainedInFrame } from '@/lib/canvas/frame-membership';
import { getDefaultFontFamily } from '@/utils/fontPreferences';

interface UseCanvasActionsOptions {
  elements: DriplElement[];
}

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

      const candidate = input.existingElementId
        ? store.elementsById.get(input.existingElementId)
        : undefined;
      const existing = candidate?.type === 'text' ? candidate : undefined;
      if (
        input.existingElementId &&
        (!existing ||
          existing.type !== 'text' ||
          !canTransformElement(existing, store.elementLocks, store.userId))
      ) {
        store.setTextInput(null);
        return;
      }
      const ownerId = input.containerId ?? existing?.containerId ?? existing?.boundElementId;
      const owner = ownerId ? store.elementsById.get(ownerId) : undefined;
      if (ownerId && (!owner || !canTransformElement(owner, store.elementLocks, store.userId))) {
        store.setTextInput(null);
        return;
      }
      if (!existing && store.elements.length >= MAX_SCENE_ELEMENTS) {
        store.setTextInput(null);
        return;
      }
      const fontSize = existing?.fontSize ?? 20;
      const fontFamily = existing?.fontFamily ?? getDefaultFontFamily();
      const lines = text.split('\n');
      const context = document.createElement('canvas').getContext('2d');
      if (context) context.font = `${fontSize}px ${fontFamily}`;
      const width = Math.max(
        40,
        ...lines.map(line => context?.measureText(line).width ?? line.length * (fontSize * 0.55))
      );
      let label: TextElement = {
        id: existing?.id ?? input.id,
        type: 'text',
        x: input.x,
        y: input.y,
        strokeColor: owner?.strokeColor ?? store.currentStrokeColor,
        backgroundColor: 'transparent',
        strokeWidth: 1,
        opacity: 1,
        ...existing,
        text,
        originalText: text,
        fontSize,
        fontFamily,
        width,
        height: lines.length * fontSize * 1.25,
      };
      if (owner) {
        label = { ...label, containerId: owner.id, frameId: owner.frameId, textAlign: 'center' };
        label =
          owner.type === 'arrow' || owner.type === 'line'
            ? updateArrowLabelPosition(owner as LinearElement, label)
            : updateBoundTextPosition(owner, label);
        if (existing) {
          store.updateElement(existing.id, label);
        } else {
          const updatedOwner = mutateElement(owner, {
            ...(owner.type === 'arrow' ? { labelId: label.id } : {}),
            boundElements: [...(owner.boundElements ?? []), { id: label.id, type: 'text' }],
          });
          store.setElements([
            ...store.elements.map(element => (element.id === owner.id ? updatedOwner : element)),
            label,
          ]);
        }
      } else if (existing) {
        store.updateElement(existing.id, label);
      } else {
        const frame = findContainingFrame(store.elements, label);
        store.addElement(frame ? { ...label, frameId: frame.id } : label);
      }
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
    toolLocked,
    readOnly,
    textInput,
    activeTool,
    currentStrokeColor,
  };
}
