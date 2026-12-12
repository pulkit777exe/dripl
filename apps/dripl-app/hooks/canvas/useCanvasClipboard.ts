'use client';

import { useCallback, useEffect } from 'react';
import { toast } from 'sonner';
import { v4 as uuidv4 } from 'uuid';
import { useCanvasStore } from '@/lib/store';
import { CanvasContentSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { normalizeLegacyArrowBindings } from '@dripl/common/arrow-binding';
import { loadImage, uploadImageToServer } from '@/utils/tools/image';
import { createTextElement } from '@/utils/tools/text';
import { remapElementReferences } from '@/utils/export/normalize';

function copyableSelection(): DriplElement[] {
  const { elements, selectedIds, expandSelectionWithGroups } = useCanvasStore.getState();
  const selected = expandSelectionWithGroups(selectedIds, elements);
  const ids = new Set(selected);
  for (const element of elements) {
    if (!selected.has(element.id)) continue;
    if (element.labelId) ids.add(element.labelId);
    for (const ref of element.boundElements ?? []) {
      if (ref.type === 'text') ids.add(ref.id);
    }
  }
  return elements.filter(element => ids.has(element.id) && !element.isDeleted);
}

function insertCopies(elements: DriplElement[], center = false) {
  const state = useCanvasStore.getState();
  if (state.readOnly || elements.length === 0) return;
  if (elements.length > MAX_SCENE_ELEMENTS - state.elements.length) {
    toast.error('This paste exceeds the canvas element limit.');
    return;
  }

  const ids = new Map(elements.map(element => [element.id, uuidv4()]));
  const groups = new Map<string, string>();
  for (const element of elements) {
    if (element.type === 'frame')
      groups.set(`frame-${element.id}`, `frame-${ids.get(element.id)!}`);
    if (element.groupId && !groups.has(element.groupId)) groups.set(element.groupId, uuidv4());
  }
  let dx = 10;
  let dy = 10;
  if (center) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const element of elements) {
      minX = Math.min(minX, element.x);
      minY = Math.min(minY, element.y);
      maxX = Math.max(maxX, element.x + element.width);
      maxY = Math.max(maxY, element.y + element.height);
    }
    dx = (window.innerWidth / 2 - state.panX) / state.zoom - (minX + maxX) / 2;
    dy = (window.innerHeight / 2 - state.panY) / state.zoom - (minY + maxY) / 2;
  }
  const copies = elements.map(element =>
    remapElementReferences(
      {
        ...element,
        id: ids.get(element.id)!,
        x: element.x + dx,
        y: element.y + dy,
        version: undefined,
        versionNonce: undefined,
        updated: undefined,
        fractionalIndex: undefined,
      },
      ids,
      { dropExternal: true, groups }
    )
  );

  state.addElements(copies);
  state.setSelectedIds(new Set(copies.map(element => element.id)));
}

function pasteText(text: string) {
  if (!text.trim()) return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    // Ordinary text is also a valid clipboard payload.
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
      true
    );
    return;
  }
  if (text.length > 10000) {
    toast.error('Pasted text can contain up to 10,000 characters.');
    return;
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
  insertCopies([element], true);
}

async function pasteImage(file: File) {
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
      true
    );
  } catch {
    toast.error('Could not paste the image. Try inserting it from a file.');
  }
}

export function useCanvasClipboard() {
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);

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

  const pasteFromClipboard = useCallback(async () => {
    if (useCanvasStore.getState().readOnly) return;
    try {
      if (typeof navigator.clipboard?.read === 'function') {
        const items = await navigator.clipboard.read();
        const image = items.find(item => item.types.includes('image/png'));
        if (image) {
          const blob = await image.getType('image/png');
          await pasteImage(new File([blob], 'clipboard-image.png', { type: blob.type }));
          return;
        }
        const plain = items.find(item => item.types.includes('text/plain'));
        if (plain) pasteText(await (await plain.getType('text/plain')).text());
        return;
      }
      pasteText(await navigator.clipboard.readText());
    } catch {
      toast.error('Clipboard access was blocked. Use your keyboard shortcut to paste.');
    }
  }, []);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target;
      if (
        event.defaultPrevented ||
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
      else pasteText(text);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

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

  return { duplicateSelection, copySelectedToClipboard, pasteFromClipboard, findOnCanvas };
}
