'use client';

import type { DriplElement } from '@dripl/common';

/**
 * Shared panel primitives — extracted from `PropertiesPanel`.
 *
 * Presentational buttons/labels plus the swatch palettes and the section
 * prop contract. Sections live in sibling files and subscribe to only the
 * store values they render, so a style change re-renders one section
 * instead of the whole panel.
 */

export interface PanelSectionProps {
  selectedElement: DriplElement | null | undefined;
  updateProp: (property: string, value: unknown) => void;
}

// Re-exported from the palette module so existing panel imports stay stable;
// the values themselves are Excalidraw's theme-neutral quick picks.
export { BACKGROUND_COLORS, STROKE_COLORS } from '@/lib/canvas/colors';

export const ARRANGE_BUTTON_CLASS = 'h-7 rounded text-[11px] transition-colors hover:opacity-80';

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <label
      className="text-[11px] font-semibold uppercase tracking-wider select-none"
      style={{ color: 'var(--color-panel-label)' }}
    >
      {children}
    </label>
  );
}

interface RowBtnProps {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}

export function RowBtn({ active, onClick, title, children }: RowBtnProps) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="flex-1 h-7 rounded flex items-center justify-center t-theme duration-120"
      style={
        active
          ? {
              backgroundColor: 'var(--color-panel-btn-active)',
              color: 'var(--color-panel-btn-active-text, #fff)',
              boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.15)',
            }
          : {
              backgroundColor: 'var(--color-panel-btn-bg)',
              color: 'var(--color-panel-text)',
            }
      }
      onMouseEnter={e => {
        if (!active)
          (e.currentTarget as HTMLButtonElement).style.backgroundColor =
            'var(--color-panel-btn-hover)';
      }}
      onMouseLeave={e => {
        if (!active)
          (e.currentTarget as HTMLButtonElement).style.backgroundColor =
            'var(--color-panel-btn-bg)';
      }}
    >
      {children}
    </button>
  );
}

export function ActionBtn({
  onClick,
  title,
  danger,
  disabled,
  children,
}: {
  onClick?: () => void;
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      disabled={disabled}
      className="flex-1 h-7 rounded flex items-center justify-center t-theme duration-120 disabled:pointer-events-none disabled:opacity-50"
      style={{
        backgroundColor: 'var(--color-panel-btn-bg)',
        color: 'var(--color-panel-text)',
      }}
      onMouseEnter={e => {
        (e.currentTarget as HTMLButtonElement).style.backgroundColor = danger
          ? 'rgba(224,49,49,0.15)'
          : 'var(--color-panel-btn-hover)';
        if (danger) (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-destructive)';
      }}
      onMouseLeave={e => {
        (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'var(--color-panel-btn-bg)';
        (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-panel-text)';
      }}
    >
      {children}
    </button>
  );
}
