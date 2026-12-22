'use client';

import { useRef, useState } from 'react';
import type { ImageElement } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { canTransformElement } from '@/lib/store/selection';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader } from './CanvasDialogChrome';

const full = { x: 0, y: 0, width: 1, height: 1 };
type Crop = NonNullable<ImageElement['crop']>;
type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'move';

export function ImageCropModal({
  element,
  onClose,
}: {
  element: ImageElement;
  onClose: () => void;
}) {
  const [crop, setCrop] = useState<Crop>(element.crop ?? full);
  const preview = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ handle: Handle; x: number; y: number; crop: Crop } | null>(null);
  const begin = (handle: Handle, event: React.PointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { handle, x: event.clientX, y: event.clientY, crop };
  };
  const move = (event: React.PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    const box = preview.current?.getBoundingClientRect();
    if (!active || !box) return;
    const dx = (event.clientX - active.x) / box.width;
    const dy = (event.clientY - active.y) / box.height;
    const initial = active.crop;
    if (active.handle === 'move') {
      setCrop({
        ...initial,
        x: Math.max(0, Math.min(1 - initial.width, initial.x + dx)),
        y: Math.max(0, Math.min(1 - initial.height, initial.y + dy)),
      });
      return;
    }
    let left = initial.x,
      right = initial.x + initial.width,
      top = initial.y,
      bottom = initial.y + initial.height;
    if (active.handle.includes('w')) left = Math.max(0, Math.min(right - 0.02, left + dx));
    else right = Math.min(1, Math.max(left + 0.02, right + dx));
    if (active.handle.includes('n')) top = Math.max(0, Math.min(bottom - 0.02, top + dy));
    else bottom = Math.min(1, Math.max(top + 0.02, bottom + dy));
    setCrop({ x: left, y: top, width: right - left, height: bottom - top });
  };
  const apply = () => {
    const state = useCanvasStore.getState();
    const live = state.elementsById.get(element.id);
    if (
      live?.type === 'image' &&
      !state.readOnly &&
      canTransformElement(live, state.elementLocks, state.userId)
    ) {
      const initial = live.crop ?? full;
      state.updateElement(live.id, {
        crop:
          crop.x === 0 && crop.y === 0 && crop.width === 1 && crop.height === 1 ? undefined : crop,
        width: (live.width * crop.width) / initial.width,
        height: (live.height * crop.height) / initial.height,
      });
    }
    onClose();
  };
  return (
    <CanvasModal
      onClose={onClose}
      labelledBy="crop-title"
      contentClassName="w-full max-w-xl rounded-xl border border-border bg-card shadow-xl"
    >
      <CanvasDialogHeader
        id="crop-title"
        title="Crop image"
        closeLabel="Cancel crop"
        onClose={onClose}
      />
      <div className="p-5">
        <div
          ref={preview}
          className="relative mx-auto w-fit max-w-full select-none overflow-hidden"
        >
          {/* The original remote image is required to position the crop. */}
          <img
            src={element.src}
            alt="Image to crop"
            draggable={false}
            className="block max-h-[55vh] max-w-full"
          />
          <div
            role="group"
            aria-label="Crop selection"
            className="absolute cursor-move border-2 border-white touch-none"
            style={{
              left: `${crop.x * 100}%`,
              top: `${crop.y * 100}%`,
              width: `${crop.width * 100}%`,
              height: `${crop.height * 100}%`,
              boxShadow: '0 0 0 100vmax #0008',
            }}
            onPointerDown={e => begin('move', e)}
            onPointerMove={move}
            onPointerUp={() => {
              gesture.current = null;
            }}
            onPointerCancel={() => {
              gesture.current = null;
            }}
          >
            {(['nw', 'ne', 'sw', 'se'] as const).map(handle => (
              <div
                key={handle}
                data-testid={`crop-${handle}`}
                className="absolute size-4 rounded-sm border border-black bg-white touch-none"
                style={{
                  [handle.includes('n') ? 'top' : 'bottom']: -2,
                  [handle.includes('w') ? 'left' : 'right']: -2,
                  cursor: `${handle}-resize`,
                }}
                onPointerDown={e => begin(handle, e)}
              />
            ))}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {(['x', 'y', 'width', 'height'] as const).map(field => (
            <label key={field} className="text-xs capitalize">
              {field} %
              <input
                type="number"
                aria-label={`Crop ${field} percent`}
                className="ml-2 w-16 rounded border border-border bg-card p-1"
                min={field === 'width' || field === 'height' ? 2 : 0}
                max={100}
                value={Math.round(crop[field] * 100)}
                onChange={e => {
                  const value = Number(e.target.value) / 100;
                  if (!Number.isFinite(value)) return;
                  setCrop(current => ({
                    ...current,
                    [field]: Math.max(
                      field === 'width' || field === 'height' ? 0.02 : 0,
                      Math.min(
                        field === 'x'
                          ? 1 - current.width
                          : field === 'y'
                            ? 1 - current.height
                            : field === 'width'
                              ? 1 - current.x
                              : 1 - current.y,
                        value
                      )
                    ),
                  }));
                }}
              />
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-between gap-2">
          <button type="button" className="canvas-dialog-secondary" onClick={() => setCrop(full)}>
            Reset crop
          </button>
          <div className="flex gap-2">
            <button type="button" className="canvas-dialog-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="canvas-dialog-primary" onClick={apply}>
              Apply crop
            </button>
          </div>
        </div>
      </div>
    </CanvasModal>
  );
}
