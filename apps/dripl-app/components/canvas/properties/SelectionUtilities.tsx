'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/app/context/AuthContext';
import { useCanvasStore } from '@/lib/store';
import { saveShapeSet, shapeLibraryPrefix } from '@/app/library/shape-library';
import { collectCopyElements, createCopies } from '@/lib/canvas/insert-copies';
import { setSelectionLocked } from '@/lib/canvas/locking';
import { wrapSelectionInFrame } from '@/lib/canvas/frame-actions';
import { getParentFrameId } from '@dripl/common/frame-membership';

export function SelectionUtilities() {
  const selection = useCanvasStore(state => state.selectedIds);
  const elements = useCanvasStore(state => state.elements);
  const readOnly = useCanvasStore(state => state.readOnly);
  const { user, loading } = useAuth();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  if (!selection.size || readOnly) return null;
  const selected = elements.filter(element => selection.has(element.id));
  const canWrap = selected.every(element => element.type !== 'frame' && !getParentFrameId(element));
  function save() {
    if (!name.trim() || loading) return;
    const state = useCanvasStore.getState();
    const ids = state.expandSelectionWithGroups(state.selectedIds, state.elements);
    const copies = createCopies(collectCopyElements(state.elements, ids), 0, 0);
    if (!copies.length) return;
    try {
      saveShapeSet(window.localStorage, shapeLibraryPrefix(user?.id), {
        id: crypto.randomUUID(),
        name: name.trim().slice(0, 200),
        elements: copies,
      });
      toast.success('Saved to your shape library.');
      setSaving(false);
      setName('');
    } catch {
      toast.error('Could not save to the shape library.');
    }
  }
  return (
    <section className="space-y-2 border-t border-border pt-2">
      <button
        type="button"
        disabled={!canWrap}
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() => {
          if (!wrapSelectionInFrame()) toast.error('Unable to wrap the selection.');
        }}
      >
        Wrap in frame
      </button>
      <button
        type="button"
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() =>
          window.dispatchEvent(
            new CustomEvent('dripl:fit-elements', { detail: { elementIds: [...selection] } })
          )
        }
      >
        Fit selection
      </button>
      <button
        type="button"
        className="canvas-dialog-secondary w-full text-xs"
        onClick={() => setSelectionLocked(selection, true)}
      >
        Lock selection
      </button>
      {!saving ? (
        <button
          type="button"
          className="canvas-dialog-secondary w-full text-xs"
          onClick={() => setSaving(true)}
        >
          Save to shape library
        </button>
      ) : (
        <form
          className="space-y-1"
          onSubmit={event => {
            event.preventDefault();
            save();
          }}
        >
          <input
            aria-label="Shape set name"
            placeholder="Shape set name"
            value={name}
            maxLength={200}
            onChange={e => setName(e.target.value)}
            className="w-full rounded border border-border bg-card p-2 text-xs"
            autoFocus
          />
          <div className="flex gap-1">
            <button
              type="button"
              className="canvas-dialog-secondary flex-1"
              onClick={() => setSaving(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim() || loading}
              className="canvas-dialog-primary flex-1"
            >
              Save
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
