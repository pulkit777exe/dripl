'use client';

import { useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import {
  AlignHorizontalJustifyStart,
  AlignHorizontalJustifyCenter,
  AlignHorizontalJustifyEnd,
  AlignVerticalJustifyStart,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignHorizontalSpaceBetween,
  AlignVerticalSpaceBetween,
} from 'lucide-react';
import { useCanvasStore } from '@/lib/store';
import { arrangementUnits } from '@/lib/store/arrangeActions';
import { ARRANGE_BUTTON_CLASS, SectionLabel } from './PanelPrimitives';

const ALIGN = [
  { mode: 'left', label: 'Align left', Icon: AlignHorizontalJustifyStart },
  { mode: 'center', label: 'Align horizontal centers', Icon: AlignHorizontalJustifyCenter },
  { mode: 'right', label: 'Align right', Icon: AlignHorizontalJustifyEnd },
  { mode: 'top', label: 'Align top', Icon: AlignVerticalJustifyStart },
  { mode: 'middle', label: 'Align vertical centers', Icon: AlignVerticalJustifyCenter },
  { mode: 'bottom', label: 'Align bottom', Icon: AlignVerticalJustifyEnd },
] as const;
const DISTRIBUTE = [
  { axis: 'horizontal', label: 'Distribute horizontally', Icon: AlignHorizontalSpaceBetween },
  { axis: 'vertical', label: 'Distribute vertically', Icon: AlignVerticalSpaceBetween },
] as const;

export function ArrangeSection() {
  const state = useCanvasStore(
    useShallow(s => ({
      elements: s.elements,
      selectedIds: s.selectedIds,
      elementLocks: s.elementLocks,
      userId: s.userId,
      readOnly: s.readOnly,
      alignElements: s.alignElements,
      distributeElements: s.distributeElements,
    }))
  );
  const count = useMemo(() => arrangementUnits(state).length, [state]);
  return (
    <section className="space-y-1.5" aria-label="Align and distribute selected elements">
      <SectionLabel>Arrange</SectionLabel>
      <div className="grid grid-cols-3 gap-1">
        {ALIGN.map(({ mode, label, Icon }) => (
          <button
            key={mode}
            type="button"
            className={ARRANGE_BUTTON_CLASS}
            disabled={state.readOnly || count < 2}
            onClick={() => state.alignElements(mode)}
            title={label}
            aria-label={label}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1">
        {DISTRIBUTE.map(({ axis, label, Icon }) => (
          <button
            key={axis}
            type="button"
            className={ARRANGE_BUTTON_CLASS}
            disabled={state.readOnly || count < 3}
            onClick={() => state.distributeElements(axis)}
            title={label}
            aria-label={label}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        ))}
      </div>
    </section>
  );
}
