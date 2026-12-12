'use client';

import { useModalAnimation } from '@/hooks/useModalAnimation';
import { HelpCircle, X, Github, Keyboard } from 'lucide-react';
import { CanvasModal } from './CanvasModal';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutItemProps {
  toolName: string;
  shortcut: string;
}

function ShortcutItem({ toolName, shortcut }: ShortcutItemProps) {
  return (
    <div
      className="flex justify-between items-center py-1.5"
      style={{ borderBottom: '1px solid var(--color-panel-border)' }}
    >
      <div className="text-[13px] flex-1" style={{ color: 'var(--color-panel-text)' }}>
        {toolName}
      </div>
      <div
        className="text-[11px] font-mono px-2 py-0.5 rounded min-w-12 text-center"
        style={{
          backgroundColor: 'var(--color-panel-btn-bg)',
          color: 'var(--color-panel-text)',
          border: '1px solid var(--color-panel-border)',
        }}
      >
        {shortcut}
      </div>
    </div>
  );
}

export default function HelpModal({ isOpen, onClose }: HelpModalProps) {
  const { modalState, isVisible } = useModalAnimation(isOpen);

  if (!isVisible) return null;

  return (
    <CanvasModal
      className={modalState}
      onClose={onClose}
      labelledBy="canvas-help-title"
      contentClassName="w-full max-w-4xl rounded-xl shadow-lg max-h-[90dvh] overflow-hidden flex flex-col"
      contentStyle={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
    >
      <div
        className="flex justify-between items-center px-5 py-3.5"
        style={{ borderBottom: '1px solid var(--color-panel-border)' }}
      >
        <h2
          id="canvas-help-title"
          className="text-[15px] font-semibold flex items-center gap-2"
          style={{ color: 'var(--color-panel-text)' }}
        >
          <HelpCircle size={18} style={{ color: '#E8462A' }} />
          Help
        </h2>
        <button
          onClick={onClose}
          aria-label="Close help"
          type="button"
          className="canvas-tool-button rounded-md p-1 transition-colors"
          style={{ color: 'var(--color-panel-text)' }}
        >
          <X size={18} />
        </button>
      </div>

      <div
        className="px-5 py-3 flex gap-2 flex-wrap"
        style={{ borderBottom: '1px solid var(--color-panel-border)' }}
      >
        <a
          href="https://github.com/pulkit777exe/dripl"
          className="canvas-chrome-btn inline-flex items-center gap-2 px-3 py-2 text-xs"
        >
          <Github size={14} /> Dripl on GitHub
        </a>
      </div>

      <div className="p-5 overflow-y-auto flex-1">
        <h3
          className="text-[14px] font-semibold mb-3 flex items-center gap-2"
          style={{ color: 'var(--color-panel-text)' }}
        >
          <Keyboard size={16} style={{ color: 'var(--color-panel-text)' }} />
          Keyboard shortcuts
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-0 text-sm">
          <div>
            <h4
              className="text-[11px] font-semibold uppercase tracking-wider mb-2 mt-3"
              style={{ color: 'var(--color-panel-text)' }}
            >
              Tools
            </h4>
            <ShortcutItem toolName="Hand (panning tool)" shortcut="H" />
            <ShortcutItem toolName="Selection" shortcut="V or 1" />
            <ShortcutItem toolName="Rectangle" shortcut="R or 2" />
            <ShortcutItem toolName="Diamond" shortcut="D or 3" />
            <ShortcutItem toolName="Draw (freehand)" shortcut="P or 7" />
            <ShortcutItem toolName="Ellipse" shortcut="E, O or 4" />
            <ShortcutItem toolName="Arrow" shortcut="A or 5" />
            <ShortcutItem toolName="Line" shortcut="L or 6" />
            <ShortcutItem toolName="Text" shortcut="T or 8" />
            <ShortcutItem toolName="Insert image" shortcut="9" />
            <ShortcutItem toolName="Eraser" shortcut="X or 0" />
            <ShortcutItem toolName="Frame" shortcut="F" />
          </div>

          <div>
            <h4
              className="text-[11px] font-semibold uppercase tracking-wider mb-2 mt-3"
              style={{ color: 'var(--color-panel-text)' }}
            >
              Editor
            </h4>
            <ShortcutItem toolName="Move canvas" shortcut="Space + Drag" />
            <ShortcutItem toolName="Delete" shortcut="Delete" />
            <ShortcutItem toolName="Copy" shortcut="Ctrl+C" />
            <ShortcutItem toolName="Paste" shortcut="Ctrl+V" />
            <ShortcutItem toolName="Copy style" shortcut="Ctrl+Shift+C" />
            <ShortcutItem toolName="Paste style" shortcut="Ctrl+Shift+V" />
            <ShortcutItem toolName="Nudge selection" shortcut="Arrow keys" />
            <ShortcutItem toolName="Nudge selection ×10" shortcut="Shift+Arrows" />
            <ShortcutItem toolName="Select all" shortcut="Ctrl+A" />
            <ShortcutItem toolName="Undo" shortcut="Ctrl+Z" />
            <ShortcutItem toolName="Redo" shortcut="Ctrl+Shift+Z" />
            <ShortcutItem toolName="Zoom in" shortcut="+" />
            <ShortcutItem toolName="Zoom out" shortcut="-" />
            <ShortcutItem toolName="Reset view" shortcut="Ctrl+Shift+H" />
            <ShortcutItem toolName="Fit to screen" shortcut="Ctrl+0 or Ctrl+Shift+F" />
            <ShortcutItem toolName="Toggle grid" shortcut="Ctrl+Alt+G" />
          </div>
        </div>
      </div>
    </CanvasModal>
  );
}
