'use client';

import { useLayoutEffect, useRef } from 'react';
import type { PropsWithChildren } from 'react';
import { createPortal } from 'react-dom';

interface CanvasModalProps extends PropsWithChildren {
  className?: string;
  overlayClassName?: string;
  overlayStyle?: React.CSSProperties;
  contentClassName?: string;
  contentStyle?: React.CSSProperties;
  onClose?: () => void;
  closeOnBackdrop?: boolean;
  labelledBy?: string;
  ariaLabel?: string;
}

const openDialogs: HTMLElement[] = [];

export function isCanvasModalOpen() {
  return openDialogs.length > 0;
}

function getTabStops(content: HTMLElement) {
  return Array.from(
    content.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, summary, [contenteditable="true"], [tabindex]'
    )
  ).filter(
    element =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, input[type="hidden"]') &&
      !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
      element.checkVisibility?.({ visibilityProperty: true }) !== false
  );
}

export function CanvasModal({
  children,
  className = 'is-open',
  overlayClassName = '',
  overlayStyle,
  contentClassName = '',
  contentStyle,
  onClose,
  closeOnBackdrop = true,
  labelledBy,
  ariaLabel,
}: CanvasModalProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const previousFocus = document.activeElement;
    const previousDialog = openDialogs.at(-1);
    if (previousDialog) {
      previousDialog.inert = true;
      previousDialog.setAttribute('aria-hidden', 'true');
    }
    openDialogs.push(content);
    window.dispatchEvent(new Event('dripl:canvas-modal-open'));
    const isTop = () => openDialogs.at(-1) === content;
    const focusInside = () => {
      const autofocus = content.querySelector<HTMLElement>('[data-autofocus]');
      (autofocus ?? content).focus({ preventScroll: true });
    };

    const handleFocus = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !content.contains(event.target)) {
        focusInside();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTop() || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const tabStops = getTabStops(content);
      const first = tabStops[0];
      const last = tabStops.at(-1);
      const current = document.activeElement;
      if (!first || !last || !tabStops.includes(current as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? (last ?? content) : (first ?? content)).focus();
      } else if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('focusin', handleFocus);
    document.addEventListener('keydown', handleKeyDown);
    focusInside();

    return () => {
      document.removeEventListener('focusin', handleFocus);
      document.removeEventListener('keydown', handleKeyDown);
      const wasTop = isTop();
      const index = openDialogs.indexOf(content);
      if (index !== -1) openDialogs.splice(index, 1);
      if (!wasTop) return;
      const next = openDialogs.at(-1);
      if (next) {
        next.inert = false;
        next.removeAttribute('aria-hidden');
      }
      if (
        previousFocus instanceof HTMLElement &&
        previousFocus.isConnected &&
        (!next || next.contains(previousFocus))
      ) {
        previousFocus.focus({ preventScroll: true });
      } else {
        next?.focus({ preventScroll: true });
      }
    };
  }, []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`canvas-dialog-overlay fixed inset-0 z-400 flex items-center justify-center backdrop-blur-sm t-modal ${overlayClassName} ${className}`}
      style={overlayStyle}
      onClick={event => {
        if (
          closeOnBackdrop &&
          event.target === event.currentTarget &&
          openDialogs.at(-1) === contentRef.current
        ) {
          event.stopPropagation();
          onClose?.();
        }
      }}
    >
      <div
        ref={contentRef}
        className={`canvas-dialog-content ${contentClassName}`}
        style={contentStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={ariaLabel}
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
