'use client';

import { unwrapFrame } from '@/lib/canvas/frame-actions';
import { useCanvasStore } from '@/lib/store';
import { canTransformElement } from '@/lib/store/selection';
import { getParentFrameId } from '@dripl/common/frame-membership';
import { mutateElement } from '@dripl/element/mutateElement';
import type { FrameElement } from '@dripl/common';

export function FrameSection({ frame }: { frame: FrameElement }) {
  const children = useCanvasStore(state => state.elements).filter(
    element => !element.isDeleted && getParentFrameId(element) === frame.id
  );
  const readOnly = useCanvasStore(state => state.readOnly);
  const locks = useCanvasStore(state => state.elementLocks);
  const user = useCanvasStore(state => state.userId);
  const disabled = readOnly || !canTransformElement(frame, locks, user);
  return (
    <section className="space-y-2 pb-2">
      <label className="block text-xs">
        Frame name
        <input
          key={frame.id + (frame.title ?? '')}
          defaultValue={frame.title ?? ''}
          maxLength={200}
          disabled={disabled}
          className="mt-1 w-full rounded border border-border bg-card p-2 text-xs"
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.currentTarget.value = frame.title ?? '';
              e.currentTarget.blur();
            }
          }}
          onBlur={e => {
            const state = useCanvasStore.getState();
            const live = state.elementsById.get(frame.id);
            if (
              live &&
              !state.readOnly &&
              canTransformElement(live, state.elementLocks, state.userId)
            )
              state.updateElement(frame.id, { title: e.target.value.trim() });
          }}
        />
      </label>
      <button
        type="button"
        disabled={!children.length}
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() =>
          useCanvasStore
            .getState()
            .setSelectedIds(
              new Set(
                children
                  .filter(element => canTransformElement(element, locks, user))
                  .map(element => element.id)
              )
            )
        }
      >
        Select frame contents
      </button>
      <button
        type="button"
        disabled={
          disabled ||
          !children.length ||
          children.some(element => !canTransformElement(element, locks, user))
        }
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() => {
          const state = useCanvasStore.getState();
          const members = state.elements.filter(element => getParentFrameId(element) === frame.id);
          if (
            state.readOnly ||
            members.some(element => !canTransformElement(element, state.elementLocks, state.userId))
          )
            return;
          const ids = new Set(members.map(element => element.id));
          state.setElements(
            state.elements.map(element =>
              ids.has(element.id)
                ? mutateElement(
                    element,
                    {
                      frameId: undefined,
                      ...(element.groupId === `frame-${frame.id}` ? { groupId: undefined } : {}),
                    },
                    { clearUndefined: true }
                  )
                : element
            )
          );
          state.setSelectedIds(ids);
        }}
      >
        Release frame contents
      </button>
      <button
        type="button"
        disabled={disabled || children.some(element => !canTransformElement(element, locks, user))}
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() => unwrapFrame(frame.id)}
      >
        Unwrap frame
      </button>
    </section>
  );
}
