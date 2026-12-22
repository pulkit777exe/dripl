'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { canTransformElement } from '@/lib/store/selection';
import { useCanvasStore } from '@/lib/store';
import { CanvasContentSchema, type DriplElement } from '@dripl/common';
import { normalizeLegacyArrowBindings } from '@dripl/common/arrow-binding';
import { loadImage, uploadImageToServer } from '@/utils/tools/image';
import { createTextElement } from '@/utils/tools/text';
import { collectCopyElements, insertCopies } from '@/lib/canvas/insert-copies';
import {
  parseChartData,
  chartElements,
  type ChartData,
  type ChartKind,
  type ChartOptions,
} from '@/lib/canvas/chart-data';

interface PendingChart {
  data: ChartData;
  text: string;
  fileId: string | null;
  roomId: string | null;
}

function copyableSelection(): DriplElement[] {
  const { elements, selectedIds, expandSelectionWithGroups } = useCanvasStore.getState();
  const selected = expandSelectionWithGroups(selectedIds, elements);
  return collectCopyElements(elements, selected);
}

function pasteText(
  text: string,
  offerChart?: (data: ChartData, text: string) => void,
  position?: { x: number; y: number }
) {
  if (!text.trim()) return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (Array.isArray(decoded) && decoded.length === 0) return;
  if (
    Array.isArray(decoded) &&
    decoded.some(item => item && typeof item === 'object' && 'type' in item)
  ) {
    const parsed = CanvasContentSchema.safeParse(decoded.map(normalizeLegacyArrowBindings));
    if (!parsed.success || new Set(parsed.data.map(el => el.id)).size !== parsed.data.length) {
      toast.error('The clipboard contains an invalid Dripl drawing.');
      return;
    }
    insertCopies(
      (parsed.data as DriplElement[]).filter(element => !element.isDeleted),
      position ?? true
    );
    return;
  }
  if (text.length > 10000) {
    toast.error('Pasted text can contain up to 10,000 characters.');
    return;
  }
  if (offerChart) {
    const data = parseChartData(text);
    if (data) {
      offerChart(data, text);
      return;
    }
  }

  const { currentStrokeColor } = useCanvasStore.getState();
  const element = createTextElement(
    { position: { x: 0, y: 0 }, text, fontSize: 20, fontFamily: 'sans-serif' },
    { id: uuidv4(), strokeColor: currentStrokeColor, opacity: 1 }
  );
  if (element.width > 50000 || element.height > 50000) {
    toast.error('The pasted text is too large for a single text box.');
    return;
  }
  insertCopies([element], position ?? true);
}

async function pasteImage(file: File, position?: { x: number; y: number }) {
  const { fileId, roomId, readOnly } = useCanvasStore.getState();
  if (readOnly) return;
  try {
    const src = await uploadImageToServer(file);
    const image = await loadImage(src);
    const current = useCanvasStore.getState();
    if (current.fileId !== fileId || current.roomId !== roomId) return;
    insertCopies(
      [
        {
          id: uuidv4(),
          type: 'image',
          x: 0,
          y: 0,
          width: image.displayWidth,
          height: image.displayHeight,
          src,
          opacity: 1,
        },
      ],
      position ?? true
    );
  } catch {
    toast.error('Could not paste the image. Try inserting it from a file.');
  }
}

export function useCanvasClipboard() {
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const [pendingChart, setPendingChart] = useState<PendingChart | null>(null);
  const offerChart = useCallback((data: ChartData, text: string) => {
    const { fileId, roomId, readOnly } = useCanvasStore.getState();
    if (!readOnly) setPendingChart({ data, text, fileId, roomId });
  }, []);
  const closeChart = useCallback(() => setPendingChart(null), []);
  function insertChart(kind: ChartKind | 'text', data?: ChartData, options?: ChartOptions) {
    if (!pendingChart) return;
    const { fileId, roomId, readOnly } = useCanvasStore.getState();
    if (readOnly || fileId !== pendingChart.fileId || roomId !== pendingChart.roomId) {
      closeChart();
      return;
    }
    if (kind === 'text') pasteText(pendingChart.text);
    else if (!insertCopies(chartElements(data ?? pendingChart.data, kind, options), true)) return;
    useCanvasStore.getState().setActiveTool('select');
    closeChart();
  }

  const duplicateSelection = useCallback(() => {
    insertCopies(copyableSelection());
  }, []);

  const copySelectedToClipboard = useCallback(async () => {
    const elements = copyableSelection();
    if (!elements.length) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(elements));
    } catch {
      toast.error('Could not copy to the clipboard. Check your browser permissions.');
    }
  }, []);

  const pasteFromClipboard = useCallback(
    async (position?: { x: number; y: number }) => {
      if (useCanvasStore.getState().readOnly) return;
      try {
        if (typeof navigator.clipboard?.read === 'function') {
          const items = await navigator.clipboard.read();
          const image = items.find(item => item.types.includes('image/png'));
          if (image) {
            const blob = await image.getType('image/png');
            await pasteImage(
              new File([blob], 'clipboard-image.png', { type: blob.type }),
              position
            );
            return;
          }
          const plain = items.find(item => item.types.includes('text/plain'));
          if (plain)
            pasteText(
              await (await plain.getType('text/plain')).text(),
              position ? undefined : offerChart,
              position
            );
          return;
        }
        pasteText(
          await navigator.clipboard.readText(),
          position ? undefined : offerChart,
          position
        );
      } catch {
        toast.error('Clipboard access was blocked. Use your keyboard shortcut to paste.');
      }
    },
    [offerChart]
  );

  useEffect(() => {
    const onCut = (event: ClipboardEvent) => {
      const target = event.target;
      const state = useCanvasStore.getState();
      if (
        event.defaultPrevented ||
        state.readOnly ||
        !event.clipboardData ||
        document.querySelector('.canvas-dialog-content[aria-modal="true"]') ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input,textarea,select,[role="dialog"]')))
      )
        return;
      const elements = copyableSelection();
      if (!elements.length) return;
      const ids = state.collectCascadeDeleteIds(elements.map(element => element.id));
      if (
        ids.some(id => {
          const element = state.elementsById.get(id);
          return element && !canTransformElement(element, state.elementLocks, state.userId);
        })
      )
        return;
      try {
        event.clipboardData.setData('text/plain', JSON.stringify(elements));
        event.preventDefault();
        state.deleteElements(ids);
        state.clearSelection();
      } catch {
        toast.error('Could not cut the selection.');
      }
    };
    window.addEventListener('cut', onCut);
    return () => window.removeEventListener('cut', onCut);
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (
        event.defaultPrevented ||
        document.querySelector('.canvas-dialog-content[aria-modal="true"]') ||
        useCanvasStore.getState().readOnly ||
        (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"]')))
      ) {
        return;
      }
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const image = Array.from(clipboard.files).find(file => file.type.startsWith('image/'));
      const text = clipboard.getData('text/plain');
      if (!image && !text) return;
      event.preventDefault();
      if (image) void pasteImage(image);
      else pasteText(text, offerChart);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [offerChart]);

  const findOnCanvas = useCallback(
    (query: string): number => {
      const state = useCanvasStore.getState();
      const lowerQuery = query.toLowerCase();
      const matchingIds: string[] = [];

      for (const element of state.elements) {
        if ('text' in element && typeof element.text === 'string') {
          if (element.text.toLowerCase().includes(lowerQuery)) {
            matchingIds.push(element.id);
          }
        }
        if ('name' in element && typeof (element as Record<string, unknown>).name === 'string') {
          const name = (element as Record<string, string>).name;
          if (name && name.toLowerCase().includes(lowerQuery)) {
            matchingIds.push(element.id);
          }
        }
      }

      if (matchingIds.length > 0) {
        setSelectedIds(new Set(matchingIds));
      }

      return matchingIds.length;
    },
    [setSelectedIds]
  );

  return {
    duplicateSelection,
    copySelectedToClipboard,
    pasteFromClipboard,
    findOnCanvas,
    pendingChart,
    closeChart,
    insertChart,
  };
}
