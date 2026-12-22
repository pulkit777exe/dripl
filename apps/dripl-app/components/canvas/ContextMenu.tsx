'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DriplElement } from '@dripl/common';
import { setSelectionLocked } from '@/lib/canvas/locking';
import { useCanvasStore } from '@/lib/store';
import { Copy, Trash2, Layers, RotateCcw, ClipboardPaste, Pipette, Paintbrush } from 'lucide-react';

interface ContextMenuProps {
  x: number;
  y: number;
  element: DriplElement | null;
  onClose: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onBringToFront: () => void;
  onSendToBack: () => void;
  onCopy?: () => void;
  onPaste?: () => void;
  onCopyStyle?: () => void;
  onPasteStyle?: () => void;
}

export function ContextMenu({
  x,
  y,
  element,
  onClose,
  onDuplicate,
  onDelete,
  onBringToFront,
  onSendToBack,
  onCopy,
  onPaste,
  onCopyStyle,
  onPasteStyle,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  const [closing, setClosing] = useState(false);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState({ x, y });
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const parent = menu.offsetParent?.getBoundingClientRect();
    const width = parent?.width || window.innerWidth;
    const height = parent?.height || window.innerHeight;
    const bounds = menu.getBoundingClientRect();
    setPosition({
      x: Math.max(0, Math.min(x, width - bounds.width)),
      y: Math.max(0, Math.min(y, height - bounds.height)),
    });
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [x, y]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setShow(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const handleClose = useCallback(() => {
    setClosing(true);
    const ms =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--dropdown-close-dur')
      ) || 150;
    setTimeout(() => {
      setClosing(false);
      onClose();
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
    }, ms);
  }, [onClose]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        handleClose();
      }
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [handleClose]);

  return (
    <div
      ref={menuRef}
      className={`t-dropdown absolute z-50 rounded-lg shadow-lg py-1 min-w-50 ${show && !closing ? 'is-open' : closing ? 'is-closing' : ''}`}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        maxHeight: 'calc(100% - 8px)',
        overflowY: 'auto',
        backgroundColor: 'var(--color-card)',
        border: '1px solid var(--color-border)',
        color: 'var(--color-foreground)',
      }}
      role="menu"
      onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') {
          handleClose();
          return;
        }
        const items = [
          ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)'
          ),
        ];
        if (!items.length) return;
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}
      aria-label={element ? 'Element context menu' : 'Canvas context menu'}
    >
      {element && !element.locked && onCopy && (
        <button
          className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
          onClick={() => {
            onCopy();
            handleClose();
          }}
          role="menuitem"
        >
          <Copy className="w-4 h-4" />
          Copy
        </button>
      )}
      {onPaste && (
        <button
          className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
          onClick={() => {
            onPaste();
            handleClose();
          }}
          role="menuitem"
        >
          <ClipboardPaste className="w-4 h-4" />
          Paste
        </button>
      )}
      {element && !element.locked && onCopyStyle && (
        <button
          className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
          onClick={() => {
            onCopyStyle();
            handleClose();
          }}
          role="menuitem"
        >
          <Pipette className="w-4 h-4" />
          Copy style
        </button>
      )}
      {element && !element.locked && onPasteStyle && (
        <button
          className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
          onClick={() => {
            onPasteStyle();
            handleClose();
          }}
          role="menuitem"
        >
          <Paintbrush className="w-4 h-4" />
          Paste style
        </button>
      )}
      {!element ? (
        <button
          type="button"
          className="w-full px-4 py-2 text-left hover:bg-secondary"
          role="menuitem"
          onClick={() => {
            const state = useCanvasStore.getState();
            state.setSelectedIds(
              new Set(
                state.elements
                  .filter(item => !item.isDeleted && !item.locked && !item.containerId)
                  .map(item => item.id)
              )
            );
            handleClose();
          }}
        >
          Select all
        </button>
      ) : element.locked ? (
        <button
          type="button"
          role="menuitem"
          className="w-full px-4 py-2 text-left hover:bg-secondary"
          onClick={() => {
            setSelectionLocked([element.id], false);
            handleClose();
          }}
        >
          Unlock
        </button>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="w-full px-4 py-2 text-left hover:bg-secondary"
            onClick={() => {
              const selection = useCanvasStore.getState().selectedIds;
              setSelectionLocked(selection.has(element.id) ? selection : [element.id], true);
              handleClose();
            }}
          >
            Lock selection
          </button>
          <button
            className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
            onClick={() => {
              onDuplicate();
              handleClose();
            }}
            role="menuitem"
          >
            <Copy className="w-4 h-4" />
            Duplicate
          </button>
          <div className="border-t border-[#E4E0D9] my-1" />
          <button
            className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
            onClick={() => {
              onBringToFront();
              handleClose();
            }}
            role="menuitem"
          >
            <Layers className="w-4 h-4" />
            Bring to Front
          </button>
          <button
            className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] flex items-center gap-2 text-[#1A1917]"
            onClick={() => {
              onSendToBack();
              handleClose();
            }}
            role="menuitem"
          >
            <RotateCcw className="w-4 h-4" />
            Send to Back
          </button>
          <div className="border-t border-[#E4E0D9] my-1" />
          <button
            className="w-full px-4 py-2 text-left hover:bg-[#FAE8E5] text-[#C0392B] flex items-center gap-2"
            onClick={() => {
              onDelete();
              handleClose();
            }}
            role="menuitem"
          >
            <Trash2 className="w-4 h-4" />
            Delete
          </button>
        </>
      )}
    </div>
  );
}
