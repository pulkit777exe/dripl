'use client';

import { useState, type FocusEvent, type KeyboardEvent } from 'react';
import { type ActiveTool, useCanvasStore } from '@/lib/store';
import {
  Lock,
  Hand,
  MousePointer2,
  Square,
  Diamond,
  Circle,
  ArrowRight,
  Minus,
  Pencil,
  Type,
  Image,
  Eraser,
} from 'lucide-react';
import { ExtraToolsDropdown } from './ExtraToolsDropdown';

interface Tool {
  id: ActiveTool;
  icon: React.ComponentType<{ size?: number; className?: string }> | null;
  label: string;
  shortcuts: string[];
  numericShortcut?: string;
}

const tools: Tool[] = [
  { id: 'hand', icon: Hand, label: 'Hand', shortcuts: ['h'] },
  {
    id: 'select',
    icon: MousePointer2,
    label: 'Selection',
    shortcuts: ['v', '1'],
    numericShortcut: '1',
  },
  {
    id: 'rectangle',
    icon: Square,
    label: 'Rectangle',
    shortcuts: ['r', '2'],
    numericShortcut: '2',
  },
  { id: 'diamond', icon: Diamond, label: 'Diamond', shortcuts: ['d', '3'], numericShortcut: '3' },
  { id: 'ellipse', icon: Circle, label: 'Ellipse', shortcuts: ['o', '4'], numericShortcut: '4' },
  { id: 'arrow', icon: ArrowRight, label: 'Arrow', shortcuts: ['a', '5'], numericShortcut: '5' },
  { id: 'line', icon: Minus, label: 'Line', shortcuts: ['l', '6'], numericShortcut: '6' },
  { id: 'freedraw', icon: Pencil, label: 'Freehand', shortcuts: ['p', '7'], numericShortcut: '7' },
  {
    id: 'text',
    icon: Type,
    label: 'Text',
    shortcuts: ['t', '8'],
    numericShortcut: '8',
  },
  {
    id: 'image',
    icon: Image,
    label: 'Insert Image',
    shortcuts: ['9'],
    numericShortcut: '9',
  },
  {
    id: 'eraser',
    icon: Eraser,
    label: 'Eraser',
    shortcuts: ['x', '0'],
    numericShortcut: '0',
  },
];

export function CanvasToolbar() {
  const activeTool = useCanvasStore(state => state.activeTool);
  const toolLocked = useCanvasStore(state => state.toolLocked);
  const setActiveTool = useCanvasStore(state => state.setActiveTool);
  const setToolLocked = useCanvasStore(state => state.setToolLocked);
  const readOnly = useCanvasStore(state => state.readOnly);

  const [focusedTool, setFocusedTool] = useState<string | null>(null);
  const activeToolLabel = tools.find(tool => tool.id === activeTool)?.label ?? activeTool;
  const activeButton = tools.some(tool => tool.id === activeTool) ? activeTool : 'more';
  const canFocus = (tool: string) => !readOnly || tool === 'hand' || tool === 'select';
  const preferredTool = focusedTool ?? activeButton;
  const tabStop = canFocus(preferredTool) ? preferredTool : 'select';

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLButtonElement) || !event.currentTarget.contains(event.target)) {
      return;
    }
    const tool = event.target.dataset.toolbarTool;
    if (tool) setFocusedTool(tool);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.target as Node) || event.defaultPrevented) return;
    const { key } = event;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[data-toolbar-tool]:not(:disabled)'
    ));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index === -1) return;

    event.preventDefault();
    const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    const step = key === 'ArrowLeft' ? -direction : direction;
    const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1
      : (index + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  function renderTool(tool: Tool) {
    const Icon = tool.icon;
    const isActive = activeTool === tool.id;
    return (
      <button
        type="button"
        key={tool.id}
        id={`tool-btn-${tool.id}`}
        data-toolbar-tool={tool.id}
        tabIndex={tabStop === tool.id ? 0 : -1}
        onPointerDown={event => {
          if (event.pointerType !== 'touch' && event.pointerType !== 'pen') event.preventDefault();
        }}
        onClick={() => setActiveTool(tool.id)}
        disabled={readOnly && tool.id !== 'hand' && tool.id !== 'select'}
        className="canvas-tool-button relative shrink-0 rounded-md p-1.5 t-theme duration-150 sm:p-2 disabled:cursor-not-allowed disabled:opacity-50"
        style={
          isActive
            ? {
                backgroundColor: 'var(--color-tool-active-bg)',
                color: 'var(--color-tool-active-text)',
                boxShadow:
                  '0 0 0 2px var(--color-tool-active-shadow), inset 0 1px 0 rgba(255,255,255,0.1)',
              }
            : { color: 'var(--color-tool-inactive-text)' }
        }
        onMouseEnter={event => {
          if (!isActive) event.currentTarget.style.backgroundColor = 'var(--color-tool-hover-bg)';
        }}
        onMouseLeave={event => {
          if (!isActive) event.currentTarget.style.backgroundColor = 'transparent';
        }}
        title={`${tool.label} [${tool.shortcuts.join(' / ')}]`}
        aria-label={`${tool.label} tool`}
        aria-keyshortcuts={tool.shortcuts.join(' ')}
        aria-pressed={isActive}
      >
        {Icon && <Icon size={18} />}
        {tool.numericShortcut && (
          <span
            aria-hidden="true"
            className="absolute bottom-[2px] right-[2px] min-w-[10px] select-none text-center font-mono text-[9px] leading-none opacity-75"
          >
            {tool.numericShortcut}
          </span>
        )}
      </button>
    );
  }

  return (
    <div
      className="canvas-toolbar-shell pointer-events-auto z-50 flex max-w-[calc(100vw-1rem)] select-none items-center gap-0.5 rounded-xl border px-1.5 sm:px-2"
      role="toolbar"
      aria-label="Drawing tools"
      aria-orientation="horizontal"
      onFocus={handleFocus}
      onKeyDown={handleKeyDown}
    >
      <span className="sr-only" aria-live="polite">
        {activeToolLabel} tool active
      </span>

      {/* Lock button */}
      <button
        type="button"
        data-toolbar-tool="lock"
        tabIndex={tabStop === 'lock' ? 0 : -1}
        className="canvas-tool-button shrink-0 rounded-md p-1.5 t-theme duration-150 sm:p-2"
        style={
          toolLocked
            ? {
                backgroundColor: 'var(--color-tool-active-bg)',
                color: 'var(--color-tool-active-text)',
                boxShadow:
                  '0 0 0 2px var(--color-tool-active-shadow), inset 0 1px 0 rgba(255,255,255,0.1)',
              }
            : { color: 'var(--color-tool-inactive-text)' }
        }
        onClick={() => setToolLocked(!toolLocked)}
        disabled={readOnly}
        aria-label={toolLocked ? 'Unlock current tool' : 'Lock current tool'}
        aria-pressed={toolLocked}
      >
        <div className="t-icon-swap" data-state={toolLocked ? 'b' : 'a'}>
          <span className="t-icon" data-icon="a">
            <Lock size={17} />
          </span>
          <span className="t-icon" data-icon="b">
            <Lock size={17} className="text-[var(--color-tool-active-text)]" />
          </span>
        </div>
      </button>

      {/* Separator */}
      <div
        className="w-px h-5 mx-1 shrink-0"
        style={{ backgroundColor: 'var(--color-toolbar-divider)' }}
        role="separator"
        aria-orientation="vertical"
      />

      {tools.slice(0, 2).map(renderTool)}

      <div
        className="canvas-toolbar-rail flex min-w-0 items-center gap-0.5 overflow-x-auto px-0.5 py-1.5"
        tabIndex={-1}
      >
        {tools.slice(2).map(renderTool)}
      </div>

      <ExtraToolsDropdown readOnly={readOnly} tabIndex={tabStop === 'more' ? 0 : -1} />
    </div>
  );
}
