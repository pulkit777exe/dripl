'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { getElementBounds } from '@dripl/math/intersection';
import { useCanvasStore } from '@/lib/store';

export function CanvasSearch({ fitElements }: { fitElements: (ids: string[]) => void }) {
  const elements = useCanvasStore(state => state.elements);
  const zoom = useCanvasStore(state => state.zoom);
  const panX = useCanvasStore(state => state.panX);
  const panY = useCanvasStore(state => state.panY);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const previous = useRef<{ zoom: number; panX: number; panY: number } | null>(null);

  useEffect(() => {
    const show = () => {
      if (!previous.current) {
        const state = useCanvasStore.getState();
        previous.current = { zoom: state.zoom, panX: state.panX, panY: state.panY };
      }
      setOpen(true);
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('dripl:find-on-canvas', show);
    return () => window.removeEventListener('dripl:find-on-canvas', show);
  }, []);
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle || !open) return [];
    return elements.filter(
      element =>
        !element.isDeleted &&
        ((element.type === 'text' && element.text?.toLocaleLowerCase().includes(needle)) ||
          (element.type === 'frame' && element.title?.toLocaleLowerCase().includes(needle)))
    );
  }, [elements, query, open]);
  const current = matches[index % Math.max(1, matches.length)];
  const currentId = current?.id;
  useEffect(() => {
    if (currentId) fitElements([currentId]);
  }, [currentId, fitElements]);
  const close = () => {
    const view = previous.current;
    if (view) useCanvasStore.getState().setViewport(view.zoom, view.panX, view.panY);
    previous.current = null;
    setOpen(false);
    setQuery('');
    setIndex(0);
    document.querySelector<HTMLCanvasElement>('canvas[role="application"]')?.focus();
  };
  const step = (delta: number) => {
    if (matches.length) setIndex(value => (value + delta + matches.length) % matches.length);
  };
  if (!open) return null;
  return (
    <>
      {matches.map(element => {
        const b = getElementBounds(element);
        return (
          <div
            aria-hidden="true"
            key={element.id}
            className="pointer-events-none absolute z-10 rounded border-2 border-amber-500"
            style={{
              left: b.x * zoom + panX,
              top: b.y * zoom + panY,
              width: Math.max(4, b.width * zoom),
              height: Math.max(4, b.height * zoom),
              background: element.id === currentId ? '#fbbf2440' : '#fbbf2420',
            }}
          />
        );
      })}
      <section
        aria-label="Find on canvas"
        className="absolute right-4 top-24 z-50 flex max-w-[calc(100%-2rem)] items-center gap-1 rounded-lg border border-border bg-card p-2 shadow-lg"
        onKeyDown={e => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
      >
        <input
          ref={input}
          autoFocus
          aria-label="Search canvas text"
          placeholder="Find on canvas"
          className="min-w-0 w-40 bg-transparent px-2 py-1 text-sm outline-none"
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setIndex(0);
          }}
        />
        <span aria-live="polite" className="whitespace-nowrap text-xs tabular-nums">
          {matches.length ? (index % matches.length) + 1 : 0} / {matches.length}
        </span>
        <button
          type="button"
          aria-label="Previous match"
          disabled={!matches.length}
          onClick={() => step(-1)}
          className="p-1 disabled:opacity-40"
        >
          <ChevronUp size={18} />
        </button>
        <button
          type="button"
          aria-label="Next match"
          disabled={!matches.length}
          onClick={() => step(1)}
          className="p-1 disabled:opacity-40"
        >
          <ChevronDown size={18} />
        </button>
        <button type="button" aria-label="Close search" onClick={close} className="p-1">
          <X size={18} />
        </button>
      </section>
    </>
  );
}
