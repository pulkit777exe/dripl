'use client';

import { useEffect } from 'react';
import { useCanvasStore } from '@/lib/store';
import { Minus, Plus, Undo2, Redo2, MousePointer2 } from 'lucide-react';

export function CanvasControls() {
  const penMode = useCanvasStore(state => state.penMode);
  const wheelZoom = useCanvasStore(state => state.wheelZoom);
  const objectSnap = useCanvasStore(state => state.objectSnap);
  const zoom = useCanvasStore(state => state.zoom);
  const setZoom = useCanvasStore(state => state.setZoom);
  const undo = useCanvasStore(state => state.undo);
  const redo = useCanvasStore(state => state.redo);
  const canUndo = useCanvasStore(state => state.past.length > 0);
  const canRedo = useCanvasStore(state => state.future.length > 0);
  const readOnly = useCanvasStore(state => state.readOnly);
  const marqueeSelectionMode = useCanvasStore(state => state.marqueeSelectionMode);
  const setMarqueeSelectionMode = useCanvasStore(state => state.setMarqueeSelectionMode);

  useEffect(() => {
    try {
      const state = useCanvasStore.getState();
      state.setWheelZoom(localStorage.getItem('dripl:wheel-zoom') === 'true');
      state.setObjectSnap(localStorage.getItem('dripl:object-snap') === 'true');
      state.setPenMode(localStorage.getItem('dripl:pen-mode') === 'true');
    } catch {
      /* preferences are optional */
    }
  }, []);
  const togglePreference = (name: 'wheel' | 'snap' | 'pen') => {
    const state = useCanvasStore.getState();
    const value =
      name === 'wheel' ? !state.wheelZoom : name === 'snap' ? !state.objectSnap : !state.penMode;
    if (name === 'wheel') state.setWheelZoom(value);
    else if (name === 'snap') state.setObjectSnap(value);
    else state.setPenMode(value);
    try {
      localStorage.setItem(
        name === 'wheel'
          ? 'dripl:wheel-zoom'
          : name === 'snap'
            ? 'dripl:object-snap'
            : 'dripl:pen-mode',
        String(value)
      );
    } catch {
      /* session preference remains available */
    }
  };
  const handleZoomIn = () => setZoom(Math.min(zoom * 1.1, 20));
  const handleZoomOut = () => setZoom(Math.max(zoom / 1.1, 0.1));

  return (
    <div
      className="flex min-w-0 max-w-full flex-wrap items-center gap-2 z-100"
      role="group"
      aria-label="Canvas controls"
    >
      <div className="canvas-chrome-group flex items-center overflow-hidden">
        <button
          type="button"
          aria-label="Wheel zoom"
          title={wheelZoom ? 'Wheel zoom (click for pan)' : 'Wheel pan (click for zoom)'}
          aria-pressed={wheelZoom}
          onClick={() => togglePreference('wheel')}
          className="canvas-tool-button px-2 text-xs"
        >
          {wheelZoom ? 'Zoom' : 'Pan'}
        </button>
        <button
          type="button"
          aria-label="Object snapping"
          title="Snap to objects"
          aria-pressed={objectSnap}
          onClick={() => togglePreference('snap')}
          className="canvas-tool-button px-2 text-xs"
        >
          {objectSnap ? 'Snap on' : 'Snap off'}
        </button>

        <button
          type="button"
          aria-label="Pen mode"
          aria-pressed={penMode}
          title="Use touch for navigation and pen for drawing"
          onClick={() => togglePreference('pen')}
          className="canvas-tool-button px-2 text-xs"
        >
          {penMode ? 'Pen on' : 'Pen off'}
        </button>
        <button
          type="button"
          onClick={() =>
            setMarqueeSelectionMode(
              marqueeSelectionMode === 'intersecting' ? 'contained' : 'intersecting'
            )
          }
          className="canvas-tool-button p-2.5 hover:bg-tool-hover-bg transition-colors text-tool-inactive-text hover:text-tool-hover-text"
          title={`Marquee selection: ${marqueeSelectionMode}`}
          aria-label={`Marquee selection: ${marqueeSelectionMode}`}
          aria-pressed={marqueeSelectionMode === 'contained'}
        >
          <MousePointer2 className="size-5" />
        </button>
      </div>

      <div className="canvas-chrome-group flex items-center overflow-hidden">
        <button
          type="button"
          onClick={handleZoomOut}
          className="canvas-tool-button p-2.5 hover:bg-tool-hover-bg transition-colors text-tool-inactive-text hover:text-tool-hover-text"
          title="Zoom Out (-)"
          aria-label="Zoom out"
          aria-keyshortcuts="-"
        >
          <Minus className="size-5" />
        </button>
        <span
          className="px-3 text-sm tabular-nums min-w-14 text-center"
          style={{ color: 'var(--color-foreground)' }}
          aria-live="polite"
          aria-label="Zoom level"
        >
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={handleZoomIn}
          className="canvas-tool-button p-2.5 hover:bg-tool-hover-bg transition-colors text-tool-inactive-text hover:text-tool-hover-text"
          title="Zoom In (+)"
          aria-label="Zoom in"
          aria-keyshortcuts="+"
        >
          <Plus className="size-5" />
        </button>
      </div>

      <div className="canvas-chrome-group flex items-center overflow-hidden">
        <button
          type="button"
          onClick={undo}
          disabled={readOnly || !canUndo}
          className="canvas-tool-button p-2.5 hover:bg-tool-hover-bg transition-colors disabled:opacity-50 text-tool-inactive-text hover:text-tool-hover-text"
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          aria-keyshortcuts="Control+Z Meta+Z"
        >
          <Undo2 className="size-5" />
        </button>
        <div className="w-px h-5 bg-toolbar-divider" />
        <button
          type="button"
          onClick={redo}
          disabled={readOnly || !canRedo}
          className="canvas-tool-button p-2.5 hover:bg-tool-hover-bg transition-colors disabled:opacity-50 text-tool-inactive-text hover:text-tool-hover-text"
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
        >
          <Redo2 className="size-5" />
        </button>
      </div>
    </div>
  );
}
