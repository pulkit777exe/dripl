import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import type { ArrowStyle, DriplElement } from '@dripl/common';

const rect = (id: string, extra: Partial<DriplElement> = {}): DriplElement =>
  ({
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    version: 1,
    versionNonce: 1,
    ...extra,
  }) as DriplElement;

const state = () => useCanvasStore.getState();

function reset(): void {
  useCanvasStore.setState({
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    activeTool: 'select',
    toolLocked: false,
    zoom: 1,
    panX: 0,
    panY: 0,
    gridEnabled: false,
    canvasBackground: null,
    currentStrokeColor: '#1e1e1e',
    currentBackgroundColor: 'transparent',
    currentStrokeWidth: 2,
    currentRoughness: 1,
    currentStrokeStyle: 'solid',
    currentFillStyle: 'hachure',
    currentArrowStyle: 'straight',
    drawingLifecycle: 'idle',
    draftElement: null,
    isEditingElementId: null,
    clipboard: [],
    shouldCacheIgnoreZoom: false,
    pendingEmbed: null,
    spatialVersion: 0,
    spatialChangedIds: [],
    spatialChangedIdsVersion: 0,
    past: [],
    future: [],
  });
}

beforeEach(reset);

describe('selectElement — replace by default, extend on request', () => {
  it('selects exactly the given id', () => {
    state().selectElement('a');
    expect([...state().selectedIds]).toEqual(['a']);
  });

  it('replaces the selection when addToSelection is omitted', () => {
    state().selectElement('a');
    state().selectElement('b');
    expect([...state().selectedIds]).toEqual(['b']);
  });

  it('replaces the selection when addToSelection is explicitly false', () => {
    state().selectElement('a');
    state().selectElement('b', false);
    expect([...state().selectedIds]).toEqual(['b']);
  });

  it('extends the selection when addToSelection is true', () => {
    state().selectElement('a');
    state().selectElement('b', true);
    expect([...state().selectedIds].sort()).toEqual(['a', 'b']);
  });

  it('does not duplicate an id that is already selected', () => {
    state().selectElement('a');
    state().selectElement('a', true);
    expect([...state().selectedIds]).toEqual(['a']);
  });

  it('installs a fresh Set rather than mutating the previous one', () => {
    state().selectElement('a');
    const first = state().selectedIds;
    state().selectElement('b', true);
    expect(state().selectedIds).not.toBe(first);
    expect([...first]).toEqual(['a']);
  });
});

describe('one-line state setters', () => {
  it('setToolLocked writes toolLocked', () => {
    state().setToolLocked(true);
    expect(state().toolLocked).toBe(true);
    state().setToolLocked(false);
    expect(state().toolLocked).toBe(false);
  });

  it('setCurrentArrowStyle writes every member of the arrow-style enum', () => {
    const styles: ArrowStyle[] = ['straight', 'curved', 'elbow'];
    for (const style of styles) {
      state().setCurrentArrowStyle(style);
      expect(state().currentArrowStyle).toBe(style);
    }
  });

  it('setDrawingLifecycle writes both lifecycle phases', () => {
    for (const phase of ['idle', 'drawing'] as const) {
      state().setDrawingLifecycle(phase);
      expect(state().drawingLifecycle).toBe(phase);
    }
  });

  it('setPendingEmbed stores the url and title together', () => {
    state().setPendingEmbed('https://example.com', 'Example');
    expect(state().pendingEmbed).toEqual({ url: 'https://example.com', title: 'Example' });
  });

  it('setPendingEmbed with no title stores an absent title, not an empty string', () => {
    state().setPendingEmbed('https://example.com');
    expect(state().pendingEmbed).toEqual({ url: 'https://example.com' });
    expect(state().pendingEmbed?.title).toBeUndefined();
  });

  it('clearPendingEmbed returns to null, so the modal has a falsy sentinel', () => {
    state().setPendingEmbed('https://example.com', 'Example');
    state().clearPendingEmbed();
    expect(state().pendingEmbed).toBeNull();
  });

  it('clearClipboard empties the array rather than nulling it', () => {
    state().setClipboard([rect('a'), rect('b')]);
    expect(state().clipboard).toHaveLength(2);
    state().clearClipboard();
    expect(state().clipboard).toEqual([]);
  });
});

describe('commitDraft — refusals', () => {
  it('returns null and leaves the scene alone when there is no draft', () => {
    const before = state().elements;
    expect(state().commitDraft()).toBeNull();
    expect(state().elements).toBe(before);
    expect(state().draftElement).toBeNull();
    expect(state().drawingLifecycle).toBe('idle');
    expect(state().past).toHaveLength(0);
  });

  it('discards a draft whose id is already committed, without writing a duplicate', () => {
    state().setElements([rect('a', { version: 5 })]);
    state().clearHistory();
    state().setDraftElement(rect('a', { x: 999 }));

    const committed = state().commitDraft();

    expect(committed).toBeNull();
    const after = state();
    expect(after.elements).toHaveLength(1);
    expect(after.elements[0]?.x).toBe(0);
    expect(after.elements[0]?.version).toBe(5);
    expect(after.draftElement).toBeNull();
    expect(after.drawingLifecycle).toBe('idle');
    expect(after.past).toHaveLength(0);
  });

  it('writes the committed element into both the array and the id map', () => {
    state().setDraftElement(rect('a'));
    const committed = state().commitDraft();
    expect(committed).not.toBeNull();
    const after = state();
    expect(after.elements.map(e => e.id)).toEqual(['a']);
    expect(after.elementsById.get('a')).toBe(after.elements[0]);
    expect(after.draftElement).toBeNull();
    expect(after.drawingLifecycle).toBe('idle');
    expect(after.past).toHaveLength(1);
  });
});
