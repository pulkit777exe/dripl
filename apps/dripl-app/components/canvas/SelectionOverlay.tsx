'use client';

import React from 'react';
import { DriplElement, Point } from '@dripl/common';
import { deleteLinearVertex, editLinearVertices } from '@/lib/canvas/linear-actions';
import { getElementBounds, elementLocalPointToWorld } from '@dripl/math/intersection';

interface SelectionOverlayProps {
  zoom: number;
  panX: number;
  panY: number;
  elements: DriplElement[];
  selectedIds: Set<string>;
  onResizeStart: (handle: ResizeHandle, e: React.PointerEvent) => void;
  onRotateStart: (e: React.PointerEvent) => void;
  marqueeSelection?: { start: Point; end: Point; active: boolean } | null;
}

export type ResizeHandle =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'arrow-start'
  | 'arrow-end'
  | `arrow-point-${number}`
  | `arrow-insert-${number}`;

export function SelectionOverlay({
  zoom,
  panX,
  panY,
  elements,
  selectedIds,
  onResizeStart,
  onRotateStart,
  marqueeSelection,
}: SelectionOverlayProps) {
  const [vertices, setVertices] = React.useState<{ id: string; indices: Set<number> } | null>(null);
  const selectionKey = selectedIds.size === 1 ? [...selectedIds][0] : undefined;
  React.useEffect(() => {
    setVertices(null);
  }, [selectionKey]);
  if (marqueeSelection?.active) return null;

  if (selectedIds.size === 0) return null;

  const selected = elements.filter(el => selectedIds.has(el.id));
  if (selected.length === 0) return null;

  const customStyleSheet = `
    .dripl-corner-handle {
      width: 10px;
      height: 10px;
      background-color: var(--color-panel-bg, #FAFAF7);
      border: 1.5px solid var(--color-primary, #E8462A);
      border-radius: 3px;
      position: absolute;
      pointer-events: auto;
      z-index: 20;
      box-sizing: border-box;
      transition: transform 0.1s cubic-bezier(0.3, 0, 0, 1), background-color 0.1s ease;
    }

    .dripl-corner-handle:hover {
      transform: scale(1.3);
      background-color: var(--color-primary, #E8462A);
      border-color: var(--color-primary, #E8462A);
    }

    .dripl-corner-handle.nw-handle { top: -6px; left: -6px; cursor: nw-resize; }
    .dripl-corner-handle.ne-handle { top: -6px; right: -6px; cursor: ne-resize; }
    .dripl-corner-handle.se-handle { bottom: -6px; right: -6px; cursor: se-resize; }
    .dripl-corner-handle.sw-handle { bottom: -6px; left: -6px; cursor: sw-resize; }

    .dripl-corner-handle.e-handle { right: -6px; top: calc(50% - 5px); cursor: ew-resize; }
    .dripl-corner-handle.w-handle { left: -6px; top: calc(50% - 5px); cursor: ew-resize; }
    .dripl-rotate-handle {
      width: 10px;
      height: 10px;
      background-color: var(--color-panel-bg, #FAFAF7);
      border: 1.5px solid var(--color-primary, #E8462A);
      border-radius: 50%;
      position: absolute;
      pointer-events: auto;
      z-index: 20;
      box-sizing: border-box;
      cursor: grab;
      top: -24px;
      left: 50%;
      transform: translateX(-50%);
      transition: transform 0.1s cubic-bezier(0.3, 0, 0, 1), background-color 0.1s ease;
    }

    .dripl-rotate-handle:hover {
      transform: translateX(-50%) scale(1.3);
      background-color: var(--color-primary, #E8462A);
      border-color: var(--color-primary, #E8462A);
    }

    .dripl-rotate-handle:active {
      cursor: grabbing;
    }

    .dripl-linear-handle {
      width: 12px;
      height: 12px;
      background-color: var(--color-tool-active-bg, rgba(232, 70, 42, 0.25));
      border: 1.5px solid var(--color-primary, #E8462A);
      border-radius: 50%;
      position: absolute;
      pointer-events: auto;
      z-index: 20;
      box-sizing: border-box;
      cursor: move;
      transition: transform 0.1s cubic-bezier(0.3, 0, 0, 1), background-color 0.1s ease;
    }

    .dripl-linear-handle:hover {
      transform: scale(1.3);
      background-color: var(--color-primary, #E8462A);
    }

    .dripl-linear-mid-handle {
      width: 10px;
      height: 10px;
      background-color: var(--color-tool-active-bg, rgba(232, 70, 42, 0.25));
      border: 1.5px solid var(--color-primary, #E8462A);
      border-radius: 50%;
      position: absolute;
      pointer-events: none;
      z-index: 19;
      box-sizing: border-box;
      opacity: 0.85;
    }

    .dripl-linear-insert-handle {
      width: 10px;
      height: 10px;
      background-color: var(--color-panel-bg, #FAFAF7);
      border: 1.5px solid var(--color-primary, #E8462A);
      border-radius: 50%;
      position: absolute;
      z-index: 20;
      box-sizing: border-box;
      cursor: copy;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.15s ease, transform 0.1s cubic-bezier(0.3, 0, 0, 1);
    }

    /* Midpoint-insert (+) handles reveal while an endpoint handle is
       hovered, instead of always showing (Excalidraw parity). The general
       sibling selector works because point handles precede insert handles
       in DOM order. Hidden handles must not intercept pointer events. */
    .dripl-linear-handle:hover ~ .dripl-linear-insert-handle {
      opacity: 1;
      pointer-events: auto;
    }

    .dripl-linear-insert-handle:hover {
      transform: scale(1.3);
      background-color: var(--color-primary, #E8462A);
    }
  `;

  if (selected.length > 1) {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;

    selected.forEach(el => {
      const b = getElementBounds(el);
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    });

    const sx = minX * zoom + panX;
    const sy = minY * zoom + panY;
    const sw = (maxX - minX) * zoom;
    const sh = (maxY - minY) * zoom;

    const containerStyle: React.CSSProperties = {
      position: 'absolute',
      left: sx,
      top: sy,
      width: sw,
      height: sh,
      zIndex: 10,
      pointerEvents: 'none',
      border: '1.5px dashed var(--color-primary, #E8462A)',
      boxSizing: 'border-box',
    };

    return (
      <>
        {selected.map(el => {
          const cx = el.x + el.width / 2;
          const cy = el.y + el.height / 2;
          const angle = el.angle || 0;

          const elW = el.width * zoom;
          const elH = el.height * zoom;
          const elCX = cx * zoom + panX;
          const elCY = cy * zoom + panY;

          return (
            <div
              key={`indiv-${el.id}`}
              style={{
                position: 'absolute',
                left: elCX,
                top: elCY,
                width: elW,
                height: elH,
                transform: `translate(-50%, -50%) rotate(${angle}rad)`,
                border: '1px solid var(--color-primary, #E8462A)',
                opacity: 0.45,
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: 9,
              }}
            />
          );
        })}

        <div style={containerStyle}>
          <style dangerouslySetInnerHTML={{ __html: customStyleSheet }} />

          <div
            className="dripl-corner-handle nw-handle"
            onPointerDown={e => onResizeStart('nw', e)}
          />
          <div
            className="dripl-corner-handle ne-handle"
            onPointerDown={e => onResizeStart('ne', e)}
          />
          <div
            className="dripl-corner-handle se-handle"
            onPointerDown={e => onResizeStart('se', e)}
          />
          <div
            className="dripl-corner-handle sw-handle"
            onPointerDown={e => onResizeStart('sw', e)}
          />

          <div className="dripl-rotate-handle" onPointerDown={onRotateStart} />
        </div>
      </>
    );
  }

  const el = selected[0]!;
  const isLinear = el.type === 'arrow' || el.type === 'line';

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;

  const b = getElementBounds(el);
  minX = b.x;
  minY = b.y;
  maxX = b.x + b.width;
  maxY = b.y + b.height;

  if (isLinear) {
    const containerStyle: React.CSSProperties = {
      position: 'absolute',
      left: minX * zoom + panX,
      top: minY * zoom + panY,
      width: (maxX - minX) * zoom,
      height: (maxY - minY) * zoom,
      zIndex: 10,
      pointerEvents: 'none',
      border: 'none',
      boxSizing: 'border-box',
    };

    const arrowEndpoints = (() => {
      if (!('points' in el) || !el.points || el.points.length < 2) return [];
      const points = el.points as Point[];
      const result: Array<{
        id: string;
        left: number;
        top: number;
        isEndpoint: boolean;
        isInsert: boolean;
      }> = [];

      points.forEach((pt, i) => {
        const worldPt = elementLocalPointToWorld(el, pt);
        const isEndpoint = i === 0 || i === points.length - 1;
        const handleId: ResizeHandle =
          i === 0 ? 'arrow-start' : i === points.length - 1 ? 'arrow-end' : `arrow-point-${i}`;
        result.push({
          id: handleId,
          left: (worldPt.x - minX) * zoom,
          top: (worldPt.y - minY) * zoom,
          isEndpoint,
          isInsert: false,
        });
      });

      for (let i = 0; i < points.length - 1; i++) {
        const pt1 = points[i];
        const pt2 = points[i + 1];
        if (!pt1 || !pt2) continue;
        const p1 = elementLocalPointToWorld(el, pt1);
        const p2 = elementLocalPointToWorld(el, pt2);
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        result.push({
          id: `arrow-insert-${i + 1}`,
          left: (midX - minX) * zoom,
          top: (midY - minY) * zoom,
          isEndpoint: false,
          isInsert: true,
        });
      }

      return result;
    })();

    return (
      <div style={containerStyle}>
        <style dangerouslySetInnerHTML={{ __html: customStyleSheet }} />
        {arrowEndpoints.map(({ id, left, top, isEndpoint, isInsert }) => (
          <div
            key={id}
            className={
              isEndpoint
                ? 'dripl-linear-handle'
                : isInsert
                  ? 'dripl-linear-insert-handle'
                  : 'dripl-linear-mid-handle'
            }
            style={{
              left: isEndpoint ? left - 6 : left - 5,
              top: isEndpoint ? top - 6 : top - 5,
              pointerEvents: isEndpoint ? 'auto' : undefined,
              cursor: isEndpoint ? 'move' : undefined,
              backgroundColor:
                !isInsert &&
                !isEndpoint &&
                vertices?.id === el.id &&
                vertices.indices.has(Number(id.slice('arrow-point-'.length)))
                  ? 'var(--color-primary)'
                  : undefined,
            }}
            role="button"
            tabIndex={0}
            aria-label={isInsert ? 'Insert vertex' : isEndpoint ? 'Move endpoint' : 'Move vertex'}
            title={
              isEndpoint || isInsert ? undefined : 'Drag to move · double-click or Delete to remove'
            }
            onDoubleClick={event => {
              if (isEndpoint || isInsert) return;
              event.stopPropagation();
              deleteLinearVertex(el.id, Number(id.slice('arrow-point-'.length)));
            }}
            onKeyDown={event => {
              if (isEndpoint || isInsert) return;
              const index = Number(id.slice('arrow-point-'.length));
              const indices =
                vertices?.id === el.id && vertices.indices.has(index)
                  ? vertices.indices
                  : new Set([index]);
              if (event.key === 'Delete' || event.key === 'Backspace') {
                event.preventDefault();
                event.stopPropagation();
                if (editLinearVertices(el.id, indices, 'delete')) setVertices(null);
              } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
                event.preventDefault();
                event.stopPropagation();
                if (editLinearVertices(el.id, indices, 'duplicate', 10, 10)) setVertices(null);
              } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                const step = event.shiftKey ? 10 : 1;
                editLinearVertices(
                  el.id,
                  indices,
                  'move',
                  event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
                  event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
                );
              }
            }}
            onPointerDown={event => {
              if (!isEndpoint && !isInsert) {
                const index = Number(id.slice('arrow-point-'.length));
                event.currentTarget.focus();
                if (event.shiftKey) {
                  event.preventDefault();
                  event.stopPropagation();
                  setVertices(previous => {
                    const indices = new Set(previous?.id === el.id ? previous.indices : []);
                    if (indices.has(index)) indices.delete(index);
                    else indices.add(index);
                    return { id: el.id, indices };
                  });
                  return;
                }
                setVertices({ id: el.id, indices: new Set([index]) });
              } else setVertices(null);
              onResizeStart(id as ResizeHandle, event);
            }}
          >
            {isInsert ? '+' : null}
          </div>
        ))}
      </div>
    );
  }

  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const angle = el.angle || 0;

  const screenCX = cx * zoom + panX;
  const screenCY = cy * zoom + panY;
  const screenW = el.width * zoom;
  const screenH = el.height * zoom;

  const containerStyle: React.CSSProperties = {
    position: 'absolute',
    left: screenCX,
    top: screenCY,
    width: screenW,
    height: screenH,
    transform: `translate(-50%, -50%) rotate(${angle}rad)`,
    zIndex: 10,
    pointerEvents: 'none',
    border: '1.5px solid var(--color-primary, #E8462A)',
    boxSizing: 'border-box',
  };

  return (
    <div style={containerStyle}>
      <style dangerouslySetInnerHTML={{ __html: customStyleSheet }} />

      <div className="dripl-corner-handle nw-handle" onPointerDown={e => onResizeStart('nw', e)} />
      <div className="dripl-corner-handle ne-handle" onPointerDown={e => onResizeStart('ne', e)} />
      <div className="dripl-corner-handle se-handle" onPointerDown={e => onResizeStart('se', e)} />
      <div className="dripl-corner-handle sw-handle" onPointerDown={e => onResizeStart('sw', e)} />

      <div className="dripl-corner-handle e-handle" onPointerDown={e => onResizeStart('e', e)} />
      <div className="dripl-corner-handle w-handle" onPointerDown={e => onResizeStart('w', e)} />
      <div className="dripl-rotate-handle" onPointerDown={onRotateStart} />
    </div>
  );
}

const areSelectionOverlayEqual = (
  prev: SelectionOverlayProps,
  next: SelectionOverlayProps
): boolean => {
  return (
    prev.zoom === next.zoom &&
    prev.panX === next.panX &&
    prev.panY === next.panY &&
    prev.elements === next.elements &&
    prev.selectedIds === next.selectedIds &&
    prev.onResizeStart === next.onResizeStart &&
    prev.onRotateStart === next.onRotateStart &&
    prev.marqueeSelection === next.marqueeSelection
  );
};

export const MemoizedSelectionOverlay = React.memo(SelectionOverlay, areSelectionOverlayEqual);
