'use client';

import { X } from 'lucide-react';

export function CanvasDialogHeader({
  id,
  title,
  closeLabel,
  onClose,
  disabled = false,
}: {
  id: string;
  title: string;
  closeLabel: string;
  onClose: () => void;
  disabled?: boolean;
}) {
  return (
    <header className="canvas-dialog-header">
      <h2 id={id} className="font-pixel text-xl">
        {title}
      </h2>
      <button
        type="button"
        aria-label={closeLabel}
        onClick={onClose}
        disabled={disabled}
        className="canvas-dialog-close"
      >
        <X size={18} aria-hidden="true" />
      </button>
    </header>
  );
}

export function CanvasDialogDone({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <footer className="canvas-dialog-footer">
      <button type="button" className="canvas-dialog-primary" onClick={onClick} disabled={disabled}>
        Done
      </button>
    </footer>
  );
}
