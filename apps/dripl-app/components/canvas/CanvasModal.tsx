'use client';

import { useEffect, useRef } from 'react';
import type { KeyboardEvent, PropsWithChildren } from 'react';
import { createPortal } from 'react-dom';

interface CanvasModalProps extends PropsWithChildren {
  /** The animation state is owned by the caller; this primitive is unopinionated about motion. */
  className?: string;
  overlayClassName?: string;
  overlayStyle?: React.CSSProperties;
  contentClassName?: string;
  contentStyle?: React.CSSProperties;
  onClose?: () => void;
  closeOnBackdrop?: boolean;
  labelledBy?: string;
}

function getTabStops(content: HTMLElement) {
  return Array.from(content.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, [contenteditable="true"], [tabindex]'
  )).filter(element =>
    element.tabIndex >= 0 &&
    !element.matches(':disabled, input[type="hidden"]') &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    element.checkVisibility?.({ visibilityProperty: true }) !== false
  );
}

/**
 * Shared canvas-dialog shell.
 *
 * Canvas dialogs used to each reimplement portals and backdrop clicks, with
 * different keyboard and accessibility behaviour. This component intentionally
 * keeps visual styling with each dialog, but makes dismissal and focus rules
 * consistent everywhere.
 */
export function CanvasModal({
  children,
  className = '',
  overlayClassName = '',
  overlayStyle = { backgroundColor: 'rgba(26, 25, 23, 0.6)' },
  contentClassName = '',
  contentStyle,
  onClose,
  closeOnBackdrop = true,
  labelledBy,
}: CanvasModalProps) {
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const previousFocus = document.activeElement;
    const autofocus = content.querySelector<HTMLElement>('[data-autofocus]');
    (autofocus ?? content).focus();

    return () => {
      const currentFocus = document.activeElement;
      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected &&
        (currentFocus === document.body || content.contains(currentFocus))
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && onClose) {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    const content = contentRef.current;
    if (event.key !== 'Tab' || !content) return;
    const tabStops = getTabStops(content);
    const first = tabStops[0];
    const last = tabStops.at(-1);
    const current = document.activeElement;
    if (!first || !last || !tabStops.includes(current as HTMLElement)) {
      event.preventDefault();
      (event.shiftKey ? last ?? content : first ?? content).focus();
    } else if (event.shiftKey && current === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`canvas-dialog-overlay fixed inset-0 z-400 flex items-center justify-center backdrop-blur-sm pointer-events-auto t-modal ${overlayClassName} ${className}`}
      style={overlayStyle}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onKeyDown={handleKeyDown}
      onClick={event => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose?.();
      }}
    >
      <div ref={contentRef} className={`canvas-dialog-content ${contentClassName}`} style={contentStyle} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body
  );
}
