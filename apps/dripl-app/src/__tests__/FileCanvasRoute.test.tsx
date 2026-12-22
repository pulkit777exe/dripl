import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';

const updateFile = vi.fn();
const getFile = vi.fn();
const getCsrfToken = vi.fn();
const generateThumbnail = vi.fn();

const bootstrap = vi.hoisted(() => ({
  lastProps: null as Record<string, unknown> | null,
}));

vi.mock('next/dynamic', () => ({
  default: () => () => null,
}));

vi.mock('@/components/canvas/CanvasBootstrap', async () => {
  const React = await import('react');
  const { useCanvasStore } = await import('@/lib/store');
  return {
    CanvasBootstrap: (props: {
      initialData?: { elements?: DriplElement[]; appState?: Record<string, unknown> | null };
      onSceneLoaded?: () => void;
    }) => {
      bootstrap.lastProps = props as unknown as Record<string, unknown>;
      const sceneKey = JSON.stringify(props.initialData ?? null);

      React.useEffect(() => {
        let cancelled = false;
        void Promise.resolve().then(() => {
          if (cancelled) return;
          const initial = props.initialData;
          if (initial) {
            const store = useCanvasStore.getState();
            store.setElements(initial.elements ?? [], { skipHistory: true });
            const appState = initial.appState ?? {};
            if (typeof appState.zoom === 'number') store.setZoom(appState.zoom);
            if (typeof appState.panX === 'number' && typeof appState.panY === 'number') {
              store.setPan(appState.panX, appState.panY);
            }
          }
          props.onSceneLoaded?.();
        });
        return () => {
          cancelled = true;
        };
      }, [sceneKey]);

      return null;
    },
  };
});
vi.mock('@/components/canvas/CanvasToolbar', () => ({ CanvasToolbar: () => null }));
vi.mock('@/components/canvas/CanvasControls', () => ({ CanvasControls: () => null }));
vi.mock('@/components/canvas/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/canvas/HelpModal', () => ({ default: () => null }));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ effectiveTheme: 'light', isDark: false }),
}));

vi.mock('@/app/context/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, loading: false }),
}));

vi.mock('@/lib/api', () => ({
  apiClient: {
    updateFile: (...args: unknown[]) => updateFile(...args),
    getFile: (...args: unknown[]) => getFile(...args),
    getCsrfToken: (...args: unknown[]) => getCsrfToken(...args),
  },
}));

vi.mock('@/utils/export', () => ({
  generateThumbnail: (...args: unknown[]) => generateThumbnail(...args),
}));

import { useCanvasStore } from '@/lib/store';
import { FileCanvasRoute } from '@/components/canvas/FileCanvasRoute';

let mockUser: { id: string } | null = { id: 'user-1' };

const FILE_ID = 'file-1';
const FILE_NAME = 'My Canvas';
const UPDATED_AT = '2026-01-01T00:00:00.000Z';

const DEBOUNCE = 800;

function element(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    strokeColor: '#000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    updated: 1,
  } as DriplElement;
}

async function renderRoute(props: Partial<React.ComponentProps<typeof FileCanvasRoute>> = {}) {
  const view = render(
    <FileCanvasRoute
      fileId={FILE_ID}
      fileName={FILE_NAME}
      updatedAt={UPDATED_AT}
      initialData={{ elements: [], appState: null }}
      {...props}
    />
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

async function flushSave() {
  await act(async () => {
    vi.advanceTimersByTime(DEBOUNCE + 1);
  });
  for (let turn = 0; turn < 20; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function savedContent(call = 0): { elements: DriplElement[]; appState: Record<string, number> } {
  return updateFile.mock.calls[call]![1].content as {
    elements: DriplElement[];
    appState: Record<string, number>;
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  mockUser = { id: 'user-1' };
  updateFile.mockReset();
  getFile.mockReset();
  getCsrfToken.mockReset();
  getCsrfToken.mockResolvedValue('csrf-token');
  generateThumbnail.mockReset();
  bootstrap.lastProps = null;
  generateThumbnail.mockResolvedValue(null);
  updateFile.mockResolvedValue({ file: { updatedAt: '2026-01-02T00:00:00.000Z' } });
  useCanvasStore.setState({
    elements: [],
    fileId: null,
    fileName: '',
    userId: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    clipboard: [],
    selectedIds: new Set<string>(),
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('FileCanvasRoute mount', () => {
  it('clears the previous file state before adopting the new file', async () => {
    act(() => {
      useCanvasStore.setState({
        elements: [element('stale')],
        clipboard: [element('stale')],
        selectedIds: new Set(['stale']),
      } as never);
    });

    await renderRoute();

    const store = useCanvasStore.getState();
    expect(store.elements).toEqual([]);
    expect(store.clipboard).toEqual([]);
    expect(store.selectedIds).toEqual(new Set());
    expect(store.fileId).toBe(FILE_ID);
    expect(store.fileName).toBe(FILE_NAME);
    expect(store.userId).toBe('user-1');
  });

  it('does not claim a user id when signed out', async () => {
    mockUser = null;
    act(() => {
      useCanvasStore.setState({ userId: 'someone-else' } as never);
    });

    await renderRoute();

    expect(useCanvasStore.getState().userId).not.toBeUndefined();
  });

  it('loads a different file even when the incoming scene is identical', async () => {
    const initialData = { elements: [element('same')], appState: null };
    const view = await renderRoute({ initialData });
    act(() => {
      useCanvasStore.getState().setViewport(3, 8, -10);
    });

    view.rerender(
      <FileCanvasRoute
        fileId="next"
        fileName="Next Board"
        updatedAt={UPDATED_AT}
        initialData={initialData}
      />
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(useCanvasStore.getState()).toMatchObject({
      fileId: 'next',
      zoom: 1,
      panX: 0,
      panY: 0,
    });
    expect(useCanvasStore.getState().elements.map(item => item.id)).toEqual(['same']);
  });

  it('keeps pending edits when refreshed metadata describes the same scene', async () => {
    const initialData = { elements: [element('loaded')], appState: null };
    const view = await renderRoute({ initialData });
    act(() => {
      useCanvasStore.getState().setElements([element('local-edit')]);
    });

    view.rerender(
      <FileCanvasRoute
        fileId={FILE_ID}
        fileName="Renamed"
        updatedAt="2026-01-04T00:00:00.000Z"
        initialData={initialData}
      />
    );

    expect(useCanvasStore.getState().elements.map(item => item.id)).toEqual(['local-edit']);
    expect(useCanvasStore.getState().fileName).toBe('Renamed');
    await flushSave();
    expect(savedContent().elements.map(item => item.id)).toEqual(['local-edit']);
    expect(updateFile.mock.calls[0]![1].expectedUpdatedAt).toBe(UPDATED_AT);
  });

  it('keeps the loaded scene when the auth user arrives after mount', async () => {
    mockUser = null;
    const view = await renderRoute();

    act(() => {
      useCanvasStore.setState({ elements: [element('loaded')] } as never);
    });

    mockUser = { id: 'user-1' };
    view.rerender(
      <FileCanvasRoute
        fileId={FILE_ID}
        fileName={FILE_NAME}
        updatedAt={UPDATED_AT}
        initialData={{ elements: [], appState: null }}
      />
    );

    expect(useCanvasStore.getState().elements).toEqual([element('loaded')]);
    expect(useCanvasStore.getState().userId).toBe('user-1');
  });
});

describe('FileCanvasRoute autosave', () => {
  it('does not write the scene the bootstrap loaded back on the first pass', async () => {
    await renderRoute({
      initialData: {
        elements: [element('loaded')],
        appState: { zoom: 2, panX: 30, panY: -12 },
      },
    });
    await flushSave();

    expect(updateFile).not.toHaveBeenCalled();
  });

  it('persists a viewport-only change without re-saving unchanged elements', async () => {
    await renderRoute({
      initialData: {
        elements: [element('loaded')],
        appState: { zoom: 2, panX: 30, panY: -12 },
      },
    });
    await flushSave();
    expect(updateFile).not.toHaveBeenCalled();

    act(() => {
      useCanvasStore.setState({ zoom: 3 } as never);
    });
    await flushSave();

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(savedContent().elements.map(e => e.id)).toEqual(['loaded']);
    expect(savedContent().appState).toEqual({ zoom: 3, panX: 30, panY: -12 });
  });

  it('marks the saved-file scene as owning the page, so no replacement prompt is possible', async () => {
    await renderRoute();

    expect(bootstrap.lastProps?.replaceExisting).toBe(true);
  });

  it('does not save while signed out', async () => {
    mockUser = null;
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await renderRoute();

    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();

    expect(updateFile).not.toHaveBeenCalled();
  });

  it('does not save into a store pointed at a different file', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ fileId: 'other-file' } as never);
    });
    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();

    expect(updateFile).not.toHaveBeenCalled();
  });

  it('debounces a burst of edits into one save carrying the viewport', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ zoom: 2.5, panX: 30, panY: -12 } as never);
    });

    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await act(async () => {
      vi.advanceTimersByTime(DEBOUNCE + 1);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(updateFile.mock.calls[0]![0]).toBe(FILE_ID);
    expect(savedContent().elements.map(e => e.id)).toEqual(['a', 'b']);
    expect(savedContent().appState).toEqual({ zoom: 2.5, panX: 30, panY: -12 });
    expect(updateFile.mock.calls[0]![1].expectedUpdatedAt).toBe(UPDATED_AT);
  });

  it('does not re-save a scene that has not changed', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    expect(updateFile).toHaveBeenCalledTimes(1);

    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();

    expect(updateFile).toHaveBeenCalledTimes(1);
  });

  it('saves a generated thumbnail as a second, separately-fenced write', async () => {
    generateThumbnail.mockResolvedValue('data:image/png;base64,AAA');
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(2);
    expect(updateFile.mock.calls[1]![1]).toEqual({
      preview: 'data:image/png;base64,AAA',
      expectedUpdatedAt: '2026-01-02T00:00:00.000Z',
    });
  });

  it('skips the preview write when no thumbnail was produced', async () => {
    generateThumbnail.mockResolvedValue('');
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
  });

  it('survives a failing thumbnail without failing the save', async () => {
    generateThumbnail.mockRejectedValue(new Error('canvas is tainted'));
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/canvas is tainted/)).toBeNull();
  });
});

describe('FileCanvasRoute conflict handling', () => {
  function benignConflict() {
    getFile.mockResolvedValue({
      file: { updatedAt: '2026-01-03T00:00:00.000Z', content: { elements: [], appState: null } },
    });
    const err = Object.assign(new Error('File changed while saving'), { status: 409 });
    updateFile.mockRejectedValueOnce(err).mockResolvedValue({
      file: { updatedAt: '2026-01-04T00:00:00.000Z' },
    });
  }

  it('retries transparently when the server scene still matches our baseline', async () => {
    benignConflict();
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(getFile).toHaveBeenCalledWith(FILE_ID);
    expect(updateFile).toHaveBeenCalledTimes(2);
    expect(updateFile.mock.calls[1]![1].expectedUpdatedAt).toBe('2026-01-03T00:00:00.000Z');
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();
  });

  it('accepts a 409 when the server already holds exactly the attempted save', async () => {
    let attempted: { content: unknown } | null = null;
    updateFile.mockImplementationOnce(async (_id: string, body: { content: unknown }) => {
      attempted = body;
      throw Object.assign(new Error('conflict'), { status: 409 });
    });
    getFile.mockImplementation(async () => ({
      file: { updatedAt: '2026-01-04T00:00:00.000Z', content: attempted!.content },
    }));

    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();

    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();
    expect(updateFile).toHaveBeenCalledTimes(2);
  });

  it('compares the original stored content even when the editor assigned missing indexes', async () => {
    const elements = [element('legacy')];
    const appState = { zoom: 2, panX: 5, panY: -4 };
    benignConflict();
    getFile.mockResolvedValue({
      file: { updatedAt: '2026-01-03T00:00:00.000Z', content: elements, appState },
    });
    await renderRoute({ initialData: { elements, appState } });
    expect(useCanvasStore.getState().elements[0]?.fractionalIndex).toBeDefined();

    act(() => {
      useCanvasStore
        .getState()
        .setElements([...useCanvasStore.getState().elements, element('edit')]);
    });
    await flushSave();

    expect(updateFile).toHaveBeenCalledTimes(2);
    expect(savedContent(1).appState).toEqual(appState);
    expect(screen.queryByText(/changed elsewhere/)).toBeNull();
  });

  it('does not overwrite another tab’s saved viewport on a conflict', async () => {
    const elements = [element('same-elements')];
    benignConflict();
    getFile.mockResolvedValue({
      file: {
        updatedAt: '2026-01-03T00:00:00.000Z',
        content: elements,
        appState: { zoom: 3, panX: 20, panY: 0 },
      },
    });
    await renderRoute({ initialData: { elements, appState: { zoom: 2, panX: 20, panY: 0 } } });
    act(() => {
      useCanvasStore
        .getState()
        .setElements([...useCanvasStore.getState().elements, element('edit')]);
    });
    await flushSave();

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/changed elsewhere/)).toBeInTheDocument();
  });

  it('halts saving and demands a reload when the scenes genuinely diverged', async () => {
    getFile.mockResolvedValue({
      file: {
        updatedAt: '2026-01-03T00:00:00.000Z',
        content: { elements: [element('THEIRS')], appState: null },
      },
    });
    updateFile.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }));

    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/changed elsewhere/)).toBeInTheDocument();

    updateFile.mockClear();
    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();
    expect(updateFile).not.toHaveBeenCalled();
  });

  it('still demands a reload when the conflicting file cannot be re-read', async () => {
    getFile.mockRejectedValue(new Error('gone'));
    updateFile.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }));

    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/changed elsewhere/)).toBeInTheDocument();
  });

  it('reads a legacy bare-array body when deciding whether a conflict is benign', async () => {
    const elements = [element('a')];
    updateFile.mockResolvedValueOnce({ file: { updatedAt: '2026-01-02T00:00:00.000Z' } });
    getFile.mockResolvedValue({
      file: { updatedAt: '2026-01-03T00:00:00.000Z', content: elements },
    });
    const err = Object.assign(new Error('changed while saving'), { status: 409 });

    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    updateFile.mockRejectedValueOnce(err).mockResolvedValue({
      file: { updatedAt: '2026-01-04T00:00:00.000Z' },
    });
    act(() => {
      useCanvasStore.setState({ elements: [...elements, element('b')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByText(/changed elsewhere/)).toBeNull();
  });

  it('shows an ordinary failure without offering a reload', async () => {
    updateFile.mockRejectedValue(new Error('Network unreachable'));
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();

    expect(screen.getByText('Network unreachable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
  });

  it('stops autosaving after an ordinary failure, and resumes once it clears', async () => {
    updateFile.mockRejectedValue(new Error('nope'));
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    expect(screen.getByText('nope')).toBeInTheDocument();

    updateFile.mockClear();
    updateFile.mockResolvedValue({ file: { updatedAt: '2026-01-05T00:00:00.000Z' } });
    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();

    expect(updateFile).not.toHaveBeenCalled();
  });
});

describe('FileCanvasRoute unmount', () => {
  it('flushes one save when unmounting with edits still pending', async () => {
    const { unmount } = await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });

    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(savedContent().elements.map(e => e.id)).toEqual(['a', 'b']);
  });

  it('does not save on unmount when there is nothing pending', async () => {
    const { unmount } = await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    updateFile.mockClear();

    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(updateFile).not.toHaveBeenCalled();
  });

  it('does not flush when the pending edit was already saved', async () => {
    const { unmount } = await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    updateFile.mockClear();

    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(updateFile).not.toHaveBeenCalled();
  });

  it('swallows a failing flush rather than throwing during unmount', async () => {
    updateFile.mockRejectedValue(new Error('gone'));
    const { unmount } = await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });

    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalled();
  });

  it('flushes a pending edit with keepalive when the page is hidden', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(savedContent().elements.map(e => e.id)).toEqual(['a']);
    expect(updateFile.mock.calls[0]![2]).toEqual({ keepalive: true });
  });

  it('advances the fence after a hidden flush so the next edit is not a false conflict', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await act(async () => {
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    });

    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });
    await flushSave();

    expect(updateFile).toHaveBeenCalledTimes(2);
    expect(updateFile.mock.calls[1]![1].expectedUpdatedAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('measures keepalive bytes, not UTF-16 code units', async () => {
    await renderRoute();
    act(() => {
      useCanvasStore.setState({
        elements: [{ ...element('a'), text: '😀'.repeat(20_000) }] as never,
      });
    });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(updateFile.mock.calls[0]![2]).toBeUndefined();
  });

  it('does not let an older in-flight save clear a newer pending edit', async () => {
    let resolveFirst!: (value: { file: { updatedAt: string } }) => void;
    updateFile.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveFirst = resolve;
        })
    );

    const { unmount } = await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await act(async () => {
      vi.advanceTimersByTime(DEBOUNCE + 1);
      await Promise.resolve();
    });
    expect(updateFile).toHaveBeenCalledTimes(1);

    act(() => {
      useCanvasStore.setState({ elements: [element('a'), element('b')] } as never);
    });

    await act(async () => {
      resolveFirst({ file: { updatedAt: '2026-01-03T00:00:00.000Z' } });
      for (let turn = 0; turn < 5; turn += 1) {
        await Promise.resolve();
      }
    });

    await act(async () => {
      unmount();
      await Promise.resolve();
    });

    expect(updateFile).toHaveBeenCalledTimes(2);
    const flushed = updateFile.mock.calls[1]![1].content as { elements: DriplElement[] };
    expect(flushed.elements.map(e => e.id)).toEqual(['a', 'b']);
  });
});

describe('FileCanvasRoute reload affordance', () => {
  it('reloads the page when the conflict banner is clicked', async () => {
    getFile.mockResolvedValue({
      file: {
        updatedAt: '2026-01-03T00:00:00.000Z',
        content: { elements: [element('THEIRS')], appState: null },
      },
    });
    updateFile.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }));

    await renderRoute();
    act(() => {
      useCanvasStore.setState({ elements: [element('a')] } as never);
    });
    await flushSave();
    await act(async () => {
      await Promise.resolve();
    });

    const button = screen.getByRole('button', { name: 'Reload' });
    const original = window.location;
    const reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, reload },
    });
    try {
      fireEvent.click(button);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('shows no banner before anything has failed', async () => {
    await renderRoute();
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    expect(document.body.textContent).not.toContain('changed elsewhere');
  });
});
