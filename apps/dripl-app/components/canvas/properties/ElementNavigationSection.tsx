'use client';

import { useCanvasStore } from '@/lib/store';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import {
  connectedComponent,
  createConnectedNode,
  isFlowchartNode,
  type FlowchartDirection,
} from '@/lib/canvas/flowchart-actions';
import { isSafeHttpUrl } from '@/utils/export/normalize';
import { SectionLabel, ARRANGE_BUTTON_CLASS } from './PanelPrimitives';
import { toast } from 'sonner';
import { elementDeepLink, internalElementId, navigateToElement } from '@/lib/canvas/link';
import type { DriplElement, LinearElement } from '@dripl/common';

export function ElementNavigationSection({ element }: { element: DriplElement }) {
  const elements = useCanvasStore(state => state.elements);
  const locks = useCanvasStore(state => state.elementLocks);
  const userId = useCanvasStore(state => state.userId);
  const disabled = element.locked || (locks.has(element.id) && locks.get(element.id) !== userId);
  const targets = elements.filter(
    item => !item.isDeleted && item.id !== element.id && !item.containerId
  );
  const targetId = internalElementId(element.link) ?? '';
  const connectedIds = new Set<string>();
  for (const item of elements) {
    if (item.isDeleted || (item.type !== 'arrow' && item.type !== 'line')) continue;
    const arrow = item as LinearElement;
    if (
      arrow.id === element.id ||
      arrow.startBinding?.elementId === element.id ||
      arrow.endBinding?.elementId === element.id
    ) {
      for (const id of [arrow.startBinding?.elementId, arrow.endBinding?.elementId]) {
        if (id && id !== element.id) connectedIds.add(id);
      }
    }
  }
  const labels = new Map<string, string>();
  for (const candidate of elements) {
    if (!candidate.isDeleted && candidate.containerId && candidate.type === 'text')
      labels.set(candidate.containerId, candidate.text);
  }
  const describe = (item: DriplElement) => {
    return (
      (item.type === 'text' ? item.text : (labels.get(item.id) ?? '')) ||
      `${item.type} · ${item.id.slice(0, 8)}`
    );
  };
  const options = targets.map(item => (
    <option value={item.id} key={item.id}>
      {describe(item)}
    </option>
  ));
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <SectionLabel>Navigation</SectionLabel>
      <button
        type="button"
        className="canvas-dialog-secondary w-full text-xs"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(elementDeepLink(window.location.href, element.id));
            toast.success('Element link copied.');
          } catch {
            toast.error('Could not copy the element link.');
          }
        }}
      >
        Copy element link
      </button>
      <label className="block text-xs text-muted-foreground" htmlFor="element-link-target">
        Link to element
      </label>
      <select
        id="element-link-target"
        className="w-full rounded-md border border-border bg-card p-2 text-xs"
        disabled={disabled}
        value={targetId}
        onChange={event =>
          useCanvasStore.getState().updateElement(element.id, {
            link: event.target.value
              ? `#element=${encodeURIComponent(event.target.value)}`
              : undefined,
          })
        }
      >
        <option value="">{element.link && !targetId ? 'External link' : 'No element link'}</option>
        {targetId && !targets.some(item => item.id === targetId) && (
          <option value={targetId}>Missing element</option>
        )}
        {options}
      </select>
      {targetId && (
        <button
          type="button"
          className="canvas-dialog-secondary w-full text-xs"
          disabled={!targets.some(item => item.id === targetId)}
          onClick={() => navigateToElement(targetId)}
        >
          Go to linked element
        </button>
      )}
      {element.link && isSafeHttpUrl(element.link) && (
        <a
          className="canvas-dialog-secondary w-full text-xs"
          href={element.link}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open web link
        </a>
      )}
      {element.link && !targetId && (
        <button
          type="button"
          className="canvas-dialog-secondary w-full text-xs"
          disabled={disabled}
          onClick={() => useCanvasStore.getState().updateElement(element.id, { link: undefined })}
        >
          Remove web link
        </button>
      )}
      {targetId && (
        <p className="text-[11px] text-muted-foreground">
          Double-click the linked shape to follow it.
        </p>
      )}
      {isFlowchartNode(element) && (
        <div className="space-y-1">
          <span className="text-xs text-muted-foreground">Add connected node</span>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ['arrowleft', ArrowLeft, 'left'],
                ['arrowup', ArrowUp, 'above'],
                ['arrowdown', ArrowDown, 'below'],
                ['arrowright', ArrowRight, 'right'],
              ] as const
            ).map(([direction, Icon, label]) => (
              <button
                key={direction}
                type="button"
                title={`Add node ${label}`}
                aria-label={`Add node ${label}`}
                disabled={disabled}
                className={ARRANGE_BUTTON_CLASS}
                onClick={() => createConnectedNode(element.id, direction as FlowchartDirection)}
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
        </div>
      )}
      {connectedIds.size > 0 && (
        <button
          type="button"
          className="canvas-dialog-secondary w-full text-xs"
          onClick={() =>
            useCanvasStore.getState().setSelectedIds(connectedComponent(elements, element.id))
          }
        >
          Select connected diagram
        </button>
      )}
      {targets.some(item => connectedIds.has(item.id)) && (
        <label className="block text-xs text-muted-foreground">
          Connected elements · Alt + arrow
          <select
            className="mt-1 w-full rounded-md border border-border bg-card p-2 text-xs"
            value=""
            onChange={event => navigateToElement(event.target.value)}
          >
            <option value="">Jump to…</option>
            {targets
              .filter(item => connectedIds.has(item.id))
              .map(item => (
                <option value={item.id} key={item.id}>
                  {describe(item)}
                </option>
              ))}
          </select>
        </label>
      )}
    </div>
  );
}
