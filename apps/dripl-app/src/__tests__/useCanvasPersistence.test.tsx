import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriplElement } from '@dripl/common';
import {
  useCanvasPersistence,
  type LocalCanvasCheckpoint,
} from '@/hooks/canvas/useCanvasPersistence';
import { useCanvasStore } from '@/lib/store';
import {
  loadLocalCanvasFromStorage,
  loadLocalCanvasRecovery,
  readLocalCanvasStorageValue,
  saveLocalCanvasToStorage,
  type LocalCanvasState,
} from '@/utils/localCanvasStorage';

const save = vi.hoisted(() => vi.fn());
vi.mock('@/lib/canvas-db', () => ({ saveLocalCanvasToIndexedDB: save }));

function rect(id: string): DriplElement {
  return { id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10 };
}

function write(id: string) {
  useCanvasStore.getState().setElements([rect(id)], { skipHistory: true });
}

const appState: LocalCanvasState = {
  theme: 'light',
  zoom: 1,
  panX: 0,
  panY: 0,
  currentStrokeColor: '#000',
  currentBackgroundColor: 'transparent',
  currentStrokeWidth: 2,
  currentRoughness: 1,
  currentStrokeStyle: 'solid',
  currentFillStyle: 'hachure',
  activeTool: 'select',
};

function checkpoint(): LocalCanvasCheckpoint {
  return {
    indexed: null,
    fallback: readLocalCanvasStorageValue(),
    lastModified: 0,
    recovering: false,
  };
}

async function idle() {
  await act(async () => vi.advanceTimersByTimeAsync(501));
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  save.mockReset().mockResolvedValue('saved');
  useCanvasStore.setState({
    isDrawing: false,
    isDragging: false,
    isRotating: false,
    isResizing: false,
    readOnly: false,
    selectedIds: new Set(),
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  write('loaded');
});

afterEach(async () => {
  cleanup();
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

describe('local canvas autosave', () => {
  it('only saves a changed scene and reuses the latest successful checkpoint', async () => {
    const initial = checkpoint();
    renderHook(() => useCanvasPersistence(initial, 'dark'));
    await idle();
    expect(save).not.toHaveBeenCalled();

    act(() => {
      write('first');
      useCanvasStore.getState().setZoom(2);
    });
    await idle();

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        elements: [expect.objectContaining({ id: 'first' })],
        appState: expect.objectContaining({ zoom: 2, theme: 'dark' }),
      }),
      null,
      expect.any(Function)
    );
    expect(loadLocalCanvasFromStorage().elements?.map(element => element.id)).toEqual(['first']);

    act(() => write('second'));
    await idle();
    expect(save.mock.calls[1]?.[1]).toBe(save.mock.calls[0]?.[0].revision);
  });

  it('waits until drawing settles and does not save a nonlocal canvas', async () => {
    const initial = checkpoint();
    renderHook(() => useCanvasPersistence(null, 'light'));
    const local = renderHook(() => useCanvasPersistence(initial, 'light'));
    act(() => {
      useCanvasStore.setState({ isDrawing: true });
      write('stroke');
    });
    await idle();
    expect(save).not.toHaveBeenCalled();

    act(() => useCanvasStore.setState({ isDrawing: false }));
    await idle();
    expect(save).toHaveBeenCalledTimes(1);
    local.unmount();
    act(() => write('other-canvas'));
    await idle();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps both tab copies when another tab changes the fallback before a pending save', async () => {
    saveLocalCanvasToStorage([rect('loaded')], appState);
    const initial = checkpoint();
    const { result } = renderHook(() => useCanvasPersistence(initial, 'light'));

    act(() => write('draft'));
    saveLocalCanvasToStorage([rect('other-tab')], appState);
    await idle();

    expect(result.current).toBe('conflict');
    expect(save).not.toHaveBeenCalled();
    expect(loadLocalCanvasFromStorage().elements?.map(element => element.id)).toEqual([
      'other-tab',
    ]);
    expect(useCanvasStore.getState().elements.map(element => element.id)).toEqual(['draft']);
    expect(loadLocalCanvasRecovery()?.elements.map(element => element.id)).toEqual(['draft']);

    act(() => write('improved-draft'));
    await idle();
    expect(save).not.toHaveBeenCalled();
    expect(loadLocalCanvasRecovery()?.elements.map(element => element.id)).toEqual([
      'improved-draft',
    ]);
  });

  it('pauses on a transactional conflict even when the other tab could not update the fallback', async () => {
    save.mockResolvedValue('conflict');
    const initial = checkpoint();
    const { result } = renderHook(() => useCanvasPersistence(initial, 'light'));
    act(() => write('unsaved'));
    await idle();

    expect(result.current).toBe('conflict');
    expect(loadLocalCanvasFromStorage().elements).toBeNull();
    expect(loadLocalCanvasRecovery()?.elements.map(element => element.id)).toEqual(['unsaved']);
  });

  it('continues when the fallback finishes mirroring the revision already loaded', async () => {
    const baseline = { ...checkpoint(), indexed: 'indexed-revision' };
    const { result } = renderHook(() => useCanvasPersistence(baseline, 'light'));
    saveLocalCanvasToStorage([rect('loaded')], appState, [], {
      expectedValue: null,
      lastModified: 30,
      revision: 'indexed-revision',
    });
    act(() => write('updated'));
    await idle();

    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });

  it('falls back to browser storage when IndexedDB is unavailable', async () => {
    save.mockResolvedValue('unavailable');
    const initial = checkpoint();
    const { result } = renderHook(() => useCanvasPersistence(initial, 'light'));
    act(() => write('fallback'));
    await idle();

    expect(result.current).toBeNull();
    expect(loadLocalCanvasFromStorage().elements?.map(element => element.id)).toEqual(['fallback']);
  });

  it('stages pending edits in this tab before navigation and clears them after a successful save', async () => {
    let complete!: (result: string) => void;
    save.mockReturnValue(
      new Promise(resolve => {
        complete = resolve;
      })
    );
    const initial = checkpoint();
    const local = renderHook(() => useCanvasPersistence(initial, 'light'));
    act(() => write('pending'));

    local.unmount();
    expect(loadLocalCanvasRecovery()?.elements.map(element => element.id)).toEqual(['pending']);
    expect(loadLocalCanvasFromStorage().elements).toBeNull();
    await act(async () => complete('saved'));

    expect(loadLocalCanvasRecovery()).toBeNull();
    expect(loadLocalCanvasFromStorage().elements?.map(element => element.id)).toEqual(['pending']);
  });

  it('keeps a recovered copy paused until the user chooses a save', async () => {
    const initial = { ...checkpoint(), recovering: true };
    const { result, rerender } = renderHook(
      (current: LocalCanvasCheckpoint) => useCanvasPersistence(current, 'light'),
      { initialProps: initial }
    );
    act(() => write('recovered'));
    await idle();
    expect(result.current).toBe('conflict');
    expect(save).not.toHaveBeenCalled();

    initial.retired = true;
    rerender(checkpoint());
    act(() => write('next'));
    await idle();
    expect(result.current).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
  });
});
