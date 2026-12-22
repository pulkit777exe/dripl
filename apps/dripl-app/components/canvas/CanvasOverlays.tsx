'use client';

import { Suspense, lazy } from 'react';
import type { DriplElement } from '@dripl/common';
import { getDefaultFontFamily } from '@/utils/fontPreferences';
import { useCanvasStore, type ActiveTool, type CanvasTextInput } from '@/lib/store';
import type { ContextMenuState } from '@/hooks/canvas/useContextMenu';

const ContextMenu = lazy(() => import('./ContextMenu').then(m => ({ default: m.ContextMenu })));

export function ConnectionStatusBanner({
  roomSlug,
  isConnected,
  connectionMessage,
  readOnly,
}: {
  roomSlug: string | null;
  isConnected: boolean;
  connectionMessage: string;
  readOnly: boolean;
}) {
  if (!roomSlug || (isConnected && connectionMessage === 'Connected' && !readOnly)) return null;
  return (
    <div
      className="pointer-events-none absolute left-1/2 top-32 z-30 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-full lg:top-18 border border-[#D4D0C9] bg-white/95 px-3 py-1.5 text-xs text-[#6B6860] shadow"
      role="status"
      aria-live="polite"
    >
      {readOnly ? 'View only' : connectionMessage}
    </div>
  );
}

export function TextInputOverlay({
  textInput,
  readOnly,
  zoom,
  panX,
  panY,
  onSubmit,
}: {
  textInput: CanvasTextInput | null;
  readOnly: boolean;
  zoom: number;
  panX: number;
  panY: number;
  onSubmit: (text: string) => void;
}) {
  const editing = useCanvasStore(state =>
    textInput?.existingElementId ? state.elementsById.get(textInput.existingElementId) : undefined
  );
  const owner = useCanvasStore(state =>
    textInput?.containerId ? state.elementsById.get(textInput.containerId) : undefined
  );
  if (!textInput || readOnly) return null;
  return (
    <textarea
      key={textInput.id}
      autoFocus
      defaultValue={textInput.value ?? ''}
      className="canvas-text-input absolute outline-none resize-none"
      style={{
        left: `${textInput.x * zoom + panX}px`,
        top: `${textInput.y * zoom + panY}px`,
        fontSize: `${(editing?.fontSize ?? 20) * zoom}px`,
        fontFamily: editing?.fontFamily ?? getDefaultFontFamily(),
        transform:
          editing?.angle || owner?.angle
            ? `rotate(${editing?.angle ?? owner?.angle ?? 0}rad)`
            : undefined,
        transformOrigin: 'center center',
        textAlign:
          editing?.type === 'text'
            ? editing.textAlign
            : owner && owner.type !== 'arrow'
              ? 'center'
              : 'left',
        lineHeight: 1.25,
        color: 'var(--color-default-stroke)',
        background: 'var(--color-panel-bg)',
        border: '1px dashed var(--color-primary)',
        borderRadius: 2,
        minWidth: `${Math.max(40, editing?.width ?? (owner ? owner.width - 10 : 160)) * zoom}px`,
        height: `${Math.max(28, (editing?.height ?? 28) * zoom)}px`,
        boxSizing: 'border-box',
        padding: 0,
        zIndex: 1000,
      }}
      onInput={event => {
        const editor = event.currentTarget;
        editor.style.height = 'auto';
        editor.style.height = `${Math.max(28, editor.scrollHeight + 2)}px`;
      }}
      onBlur={e => {
        onSubmit(e.target.value);
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onSubmit(e.currentTarget.value);
        }
        if (e.key === 'Escape') useCanvasStore.getState().setTextInput(null);
      }}
      aria-label="Canvas text"
      placeholder="Type text…"
    />
  );
}

export function EraserCursorRing({
  activeTool,
  cursorPosition,
  zoom,
  panX,
  panY,
}: {
  activeTool: ActiveTool;
  cursorPosition: { x: number; y: number } | null;
  zoom: number;
  panX: number;
  panY: number;
}) {
  if (activeTool !== 'eraser' || !cursorPosition) return null;
  return (
    <div
      className="absolute pointer-events-none rounded-full border"
      style={{
        left: `${cursorPosition.x * zoom + panX - 20}px`,
        top: `${cursorPosition.y * zoom + panY - 20}px`,
        width: 40,
        height: 40,
        borderColor: 'rgba(255,255,255,0.75)',
        backgroundColor: 'rgba(255,255,255,0.08)',
        zIndex: 40,
      }}
    />
  );
}

export function CanvasContextMenuHost({
  contextMenuState,
  readOnly,
  elements,
  onClose,
  onDuplicate,
  onDelete,
  onBringToFront,
  onSendToBack,
  onCopy,
  onPaste,
  onCopyStyle,
  onPasteStyle,
}: {
  contextMenuState: ContextMenuState | null;
  readOnly: boolean;
  elements: DriplElement[];
  onClose: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onCopyStyle: () => void;
  onPasteStyle: () => void;
}) {
  if (!contextMenuState || readOnly) return null;
  return (
    <Suspense fallback={null}>
      <ContextMenu
        x={contextMenuState.x}
        y={contextMenuState.y}
        element={elements.find(element => element.id === contextMenuState.elementId) ?? null}
        onClose={onClose}
        onDuplicate={onDuplicate}
        onDelete={onDelete}
        onBringToFront={onBringToFront}
        onSendToBack={onSendToBack}
        onCopy={onCopy}
        onPaste={onPaste}
        onCopyStyle={onCopyStyle}
        onPasteStyle={onPasteStyle}
      />
    </Suspense>
  );
}
