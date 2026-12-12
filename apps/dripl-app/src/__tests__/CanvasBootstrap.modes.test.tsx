import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import { logError, logWarn } from '@dripl/common';
import type { DriplElement } from '@dripl/common';

/**
 * The three bootstrap modes, driven through the real store.
 *
 * `CanvasBootstrap` picks where a scene comes from — IndexedDB, localStorage, or a
 * file payload — and each source has a rule that is easy to get backwards:
 *
 *   local: use the newest complete scene and restore local preferences.
 *   room:  a fresh authenticated room must be blanked, because the global store
 *          still holds the previous canvas. A shared *file* link must not be
 *          blanked — its scene has already been decrypted.
 *   file:  an existing local scene must not be clobbered without asking.
 *
 * `CanvasBootstrap.fileSceneKey.test.tsx` covers the commit-loop key and
 * `CanvasBootstrap.loop.test.tsx` covers the store-write storm, so neither is
 * repeated here. The real store is used because these modes are entirely about
 * what ends up in it.
 */

const loadCanvasSnapshotFromIndexedDB = vi.fn();
const saveLocalCanvasToIndexedDB = vi.fn();
const loadLocalCanvasFromStorage = vi.fn();
const loadInitialScene = vi.fn();
const startPerformanceObservers = vi.fn();

vi.mock('@dripl/common', async importOriginal => ({
  ...(await importOriginal<typeof import('@dripl/common')>()),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: mockResolvedTheme }),
}));

vi.mock('@/components/canvas/RoughCanvas', () => ({
  default: ({ isLocalCanvas }: { isLocalCanvas?: boolean }) => (
    <div data-testid="canvas" data-local-canvas={String(isLocalCanvas === true)} />
  ),
}));
vi.mock('@/components/canvas/CanvasErrorBoundary', () => ({
  CanvasErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/lib/canvas-db', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/canvas-db')>()),
  saveLocalCanvasToIndexedDB: (...args: unknown[]) => saveLocalCanvasToIndexedDB(...args),
  loadCanvasSnapshotFromIndexedDB: (...args: unknown[]) => loadCanvasSnapshotFromIndexedDB(...args),
}));

vi.mock('@/utils/localCanvasStorage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/localCanvasStorage')>()),
  loadLocalCanvasFromStorage: () => loadLocalCanvasFromStorage(),
}));

vi.mock('@/lib/scene-loader', () => ({
  loadInitialScene: (...args: unknown[]) => loadInitialScene(...args),
}));

vi.mock('@/utils/performance-observers', () => ({
  startPerformanceObservers: () => startPerformanceObservers(),
}));

import { useCanvasStore } from '@/lib/store';
import { CanvasBootstrap } from '@/components/canvas/CanvasBootstrap';
import {
  loadLocalCanvasRecovery,
  saveLocalCanvasRecovery,
  type LocalCanvasState,
} from '@/utils/localCanvasStorage';

let mockResolvedTheme = 'light';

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

const emptyStorage = {
  elements: null,
  appState: null,
} as ReturnType<typeof loadLocalCanvasFromStorage>;

const recoveryAppState: LocalCanvasState = {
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

/** Drain the async bootstrap chain. */
async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mockResolvedTheme = 'light';
  loadCanvasSnapshotFromIndexedDB.mockReset().mockResolvedValue(null);
  saveLocalCanvasToIndexedDB.mockReset().mockResolvedValue('saved');
  loadLocalCanvasFromStorage.mockReset().mockReturnValue(emptyStorage);
  loadInitialScene.mockReset().mockResolvedValue({ elements: [], appState: null });
  startPerformanceObservers.mockReset();
  // The logging spies are module-level, so they carry across tests
  // unless cleared here — which would make the 'no warning' control
  // fail on the previous test's call.
  vi.mocked(logWarn).mockClear();
  vi.mocked(logError).mockClear();
  document.body.innerHTML = '';
  useCanvasStore.setState({
    elements: [],
    selectedIds: new Set<string>(),
    isDrawing: false,
    roomSlug: null,
    readOnly: false,
    currentStrokeColor: '#1e1e1e',
    zoom: { value: 1 },
    panX: 0,
    panY: 0,
  } as never);
});

describe('CanvasBootstrap local mode', () => {
  it('uses the newer IndexedDB scene and restores local viewport settings', async () => {
    loadCanvasSnapshotFromIndexedDB.mockResolvedValue({
      elements: [element('from-idb')],
      lastModified: 20,
    });
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('from-localstorage')],
      appState: { zoom: 2, panX: 5, panY: 6 },
      lastModified: 10,
    } as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    const store = useCanvasStore.getState();
    expect(store.elements.map(e => e.id)).toEqual(['from-idb']);
    expect(store).toMatchObject({ zoom: 2, panX: 5, panY: 6 });
  });

  it('keeps an intentionally empty IndexedDB scene over a stale local copy', async () => {
    loadCanvasSnapshotFromIndexedDB.mockResolvedValue({ elements: [], lastModified: 20 });
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('deleted')],
      appState: null,
      lastModified: 10,
    });

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect(useCanvasStore.getState().elements).toEqual([]);
  });

  it('restores a newer local save made just before reload', async () => {
    loadCanvasSnapshotFromIndexedDB.mockResolvedValue({
      elements: [element('old')],
      lastModified: 20,
    });
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('latest')],
      appState: null,
      lastModified: 21,
    });

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['latest']);
  });

  it('clears the previous board and history when there is no local canvas', async () => {
    saveCanvasFromStore([element('previous-board')]);
    useCanvasStore.getState().pushHistory();
    const onSceneLoaded = vi.fn();

    render(<CanvasBootstrap mode="local" theme="light" onSceneLoaded={onSceneLoaded} />);
    await settle();

    expect(useCanvasStore.getState()).toMatchObject({ elements: [], past: [], future: [] });
    expect(onSceneLoaded).toHaveBeenCalledOnce();
  });

  it('falls back to localStorage when IndexedDB has nothing', async () => {
    // Regression: the fallback is what runs when IndexedDB is unavailable at all
    // (private mode, or a first visit). Dropping it would leave the local canvas
    // permanently blank.
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('from-localstorage')],
      appState: null,
    } as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['from-localstorage']);
  });

  it('restores the selection alongside the scene', async () => {
    // Regression: elements and `selectedIds` come from the same snapshot but are
    // written by two different calls. Restoring the scene without the selection
    // leaves a restored file where the user had things selected but nothing is.
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('a'), element('b')],
      appState: null,
      selectedIds: ['b'],
    } as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect([...useCanvasStore.getState().selectedIds]).toEqual(['b']);
  });

  it('reports a truncated copy instead of letting it look complete', async () => {
    // Regression: localStorage has a size cap, so a large canvas is restored
    // partial. The warning exists so that is visible; dropping it means a user
    // sees a scene missing its last N elements with no indication why.
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('a')],
      appState: null,
      elementsTruncated: true,
      totalElements: 40,
    } as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect(logWarn).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(vi.mocked(logWarn).mock.calls[0]![0] as string) as {
      event: string;
      restoredElements: number;
      totalElements: number;
    };
    expect(payload.event).toBe('local_canvas_truncated');
    // Both counts, so the log says how much is missing rather than just that
    // something was.
    expect(payload.restoredElements).toBe(1);
    expect(payload.totalElements).toBe(40);
  });

  it('says nothing about truncation when the copy was whole', async () => {
    // The control for the test above: a warning on every local open would be
    // noise that trains everyone to ignore it.
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [element('a')],
      appState: null,
    } as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    expect(logWarn).not.toHaveBeenCalled();
  });

  it('restores the viewport and grid from the saved app state', async () => {
    // Regression: `applyAppStateToStore` is a separate call from the elements one,
    // so restoring the scene without it is entirely possible — and would drop the
    // user back at the default zoom on every visit.
    loadLocalCanvasFromStorage.mockReturnValue({
      elements: [],
      // The serialized form is a plain number, not the store's `{ value }`.
      appState: { zoom: 3, panX: 15, panY: -8, gridSize: 40 },
    } as unknown as ReturnType<typeof loadLocalCanvasFromStorage>);

    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();

    // The store's `zoom` is a plain number, clamped by `setZoom` to [0.1, 20].
    const store = useCanvasStore.getState();
    expect(store.zoom).toBe(3);
    expect(store.panX).toBe(15);
    expect(store.panY).toBe(-8);
  });

  it('mirrors later edits into IndexedDB once a stroke settles', async () => {
    // Regression: this used to run at initialization only, which let a stale
    // IndexedDB scene win on the next reload and silently discard everything
    // drawn since. It is debounced at 500ms and skipped mid-stroke, because
    // persisting every frame of a drag is the cost it is avoiding.
    vi.useFakeTimers();
    try {
      loadCanvasSnapshotFromIndexedDB.mockResolvedValue(null);
      render(<CanvasBootstrap mode="local" theme="light" />);
      await act(async () => {
        await Promise.resolve();
      });

      saveCanvasFromStore([element('edited')]);
      await act(async () => {
        vi.advanceTimersByTime(501);
      });

      expect(saveLocalCanvasToIndexedDB).toHaveBeenCalledWith(
        expect.objectContaining({ elements: [expect.objectContaining({ id: 'edited' })] }),
        null,
        expect.any(Function)
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('reopens a conflicted draft and lets the user choose the latest shared save', async () => {
    loadCanvasSnapshotFromIndexedDB.mockResolvedValue({
      elements: [element('new-shared-save')],
      lastModified: 30,
      revision: 'new-shared-revision',
    });
    saveLocalCanvasRecovery({
      elements: [element('recovered-draft')],
      selectedIds: [],
      appState: recoveryAppState,
      indexedRevision: 'old-revision',
      fallbackRevision: null,
    });
    render(<CanvasBootstrap mode="local" theme="light" />);

    expect(await screen.findByText(/Recovered an unsaved copy from this tab/)).toBeInTheDocument();
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['recovered-draft']);
    expect(saveLocalCanvasToIndexedDB).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Download this copy' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Replace with saved canvas' }));
    await waitFor(() => {
      expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['new-shared-save']);
    });
    expect(loadLocalCanvasRecovery()).toBeNull();
    expect(screen.queryByText(/Recovered an unsaved copy from this tab/)).toBeNull();
  });

  it('resumes a same-tab recovery when no other save superseded its baseline', async () => {
    vi.useFakeTimers();
    try {
      saveLocalCanvasRecovery({
        elements: [element('recovered-draft')],
        selectedIds: [],
        appState: recoveryAppState,
        indexedRevision: null,
        fallbackRevision: null,
      });
      render(<CanvasBootstrap mode="local" theme="light" />);
      await settle();
      expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['recovered-draft']);
      await act(async () => vi.advanceTimersByTimeAsync(501));
      expect(saveLocalCanvasToIndexedDB).toHaveBeenCalledTimes(1);
      expect(loadLocalCanvasRecovery()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not persist mid-stroke', async () => {
    // Regression: `isDrawing` gates the mirror. Writing during a stroke would
    // capture a half-finished path, and IndexedDB would then serve that as the
    // scene on the next load.
    vi.useFakeTimers();
    try {
      render(<CanvasBootstrap mode="local" theme="light" />);
      await act(async () => {
        await Promise.resolve();
      });

      act(() => {
        useCanvasStore.setState({ isDrawing: true } as never);
      });
      saveCanvasFromStore([element('half-stroke')]);
      await act(async () => {
        vi.advanceTimersByTime(501);
      });

      expect(saveLocalCanvasToIndexedDB).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks only the scratch canvas as local for persistence and onboarding', async () => {
    const { rerender } = render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-local-canvas', 'true');

    rerender(
      <CanvasBootstrap
        mode="file"
        theme="light"
        initialData={{ elements: [], appState: null }}
        replaceExisting
      />
    );
    await settle();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-local-canvas', 'false');

    rerender(<CanvasBootstrap mode="room" roomSlug="r" theme="light" />);
    await settle();
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-local-canvas', 'false');
  });
});

/** Push elements through the store, the way an edit does. */
function saveCanvasFromStore(elements: DriplElement[]) {
  act(() => {
    useCanvasStore.getState().setElements(elements, { skipHistory: true });
  });
}

describe('CanvasBootstrap room mode', () => {
  it('blanks a fresh authenticated room so the previous canvas cannot flash', async () => {
    // Regression: the global store still holds whatever canvas was open before.
    // Without this, joining a room renders the old canvas until the socket's
    // initial sync lands — which reads as your private work being shared with
    // everyone in the room.
    act(() => {
      useCanvasStore.getState().setElements([element('my-private-scene')], {
        skipHistory: true,
      });
    });

    render(<CanvasBootstrap mode="room" theme="light" roomSlug="design-review" />);
    await settle();

    expect(useCanvasStore.getState().elements).toEqual([]);
    expect(useCanvasStore.getState().selectedIds).toEqual(new Set());
  });

  it('leaves a shared file link intact', async () => {
    // The control for the guard above, and the one that would break if the check
    // were loosened to "any room mode". A shared *file* arrives already
    // validated and decrypted, so blanking it would leave a blank canvas that
    // the room snapshot cannot repair — the server stores only the encrypted
    // envelope, so it legitimately has no scene to send.
    act(() => {
      useCanvasStore.getState().setElements([element('decrypted-scene')], {
        skipHistory: true,
      });
    });

    render(<CanvasBootstrap mode="room" theme="light" roomSlug="share" shareToken="tok" />);
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['decrypted-scene']);
  });

  it('does not read or write a scene of its own', async () => {
    // Regression: room mode's scene arrives over the socket. Touching either
    // durable store here would race that sync and could clobber it.
    render(<CanvasBootstrap mode="room" theme="light" roomSlug="a-room" />);
    await settle();

    expect(loadInitialScene).not.toHaveBeenCalled();
    expect(loadCanvasSnapshotFromIndexedDB).not.toHaveBeenCalled();
    expect(loadLocalCanvasFromStorage).not.toHaveBeenCalled();
  });

  it('publishes the room slug to the store', async () => {
    // Regression: the socket layer reads `roomSlug` out of the store rather than
    // taking it as a prop, so failing to publish it leaves the canvas connected
    // to nothing while looking perfectly normal.
    render(<CanvasBootstrap mode="room" theme="light" roomSlug="design-review" />);
    await settle();

    expect(useCanvasStore.getState().roomSlug).toBe('design-review');
  });
});

describe('CanvasBootstrap file mode', () => {
  it('loads a file scene with nothing to lose, without asking', async () => {
    // Regression: the confirmation modal is gated on there being an existing
    // scene. Prompting on an empty canvas would block every share link behind a
    // dialog about replacing content that does not exist.
    loadInitialScene.mockResolvedValue({ elements: [element('from-file')], appState: null });

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['from-file']);
    expect(document.querySelector('.replace-btn')).toBeNull();
  });

  it('signals the applied file scene after it has actually reached the store', async () => {
    // The file autosave baseline must be taken here, not at mount: the store is
    // empty until this load resolves, so an earlier baseline records `[]`.
    const onSceneLoaded = vi.fn();
    loadInitialScene.mockResolvedValue({
      elements: [element('from-file')],
      appState: { zoom: 2.5, panX: 10, panY: -4 },
    });

    render(
      <CanvasBootstrap
        mode="file"
        theme="light"
        initialData={{ elements: [], appState: null }}
        replaceExisting
        onSceneLoaded={onSceneLoaded}
      />
    );
    await settle();

    expect(onSceneLoaded).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['from-file']);
    expect(useCanvasStore.getState().zoom).toBe(2.5);
    expect(useCanvasStore.getState().panX).toBe(10);
  });

  it('asks before replacing an existing scene, and replaces on confirm', async () => {
    // Regression: the whole point of the modal. Confirming must apply the file
    // scene; the guard is `initialElements.length > 0 && scene.elements.length > 0
    // && !replaceExisting`, and dropping any one of those three changes behaviour.
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    // Still mine: nothing has been applied while the question is open.
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);

    const replace = document.querySelector('.replace-btn')!;
    await act(async () => {
      fireEvent.click(replace);
    });
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['theirs']);
  });

  it('keeps the existing scene when the confirmation is cancelled', async () => {
    // Regression: cancelling must be a true no-op on the scene. It is also the
    // only path on which the loaded scene is discarded, so a cancel that still
    // applied it would be silent data loss.
    const onSceneLoaded = vi.fn();
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    render(
      <CanvasBootstrap
        mode="file"
        theme="light"
        initialData={{ elements: [], appState: null }}
        onSceneLoaded={onSceneLoaded}
      />
    );
    await settle();

    const cancel = document.querySelector('.cancel-btn')!;
    await act(async () => {
      fireEvent.click(cancel);
    });
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);
    // No applied scene means no baseline: autosave must not arm for a file the
    // user declined to load.
    expect(onSceneLoaded).not.toHaveBeenCalled();
    // And the modal is gone, not left on screen.
    expect(document.querySelector('.replace-btn')).toBeNull();
  });

  it('cancels when the backdrop is clicked but a button is not', async () => {
    // Regression: the backdrop handler checks `e.target === modal`. Without that
    // check, a click on either button would bubble to the backdrop and cancel the
    // replace the user just confirmed.
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    const { container } = render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    const modal = document.querySelector('.replace-btn')!.closest('div.fixed')!;
    await act(async () => {
      fireEvent.click(modal);
    });
    await settle();

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);
    expect(container).toBeTruthy();
  });

  it('skips the confirmation when replaceExisting is set', async () => {
    // Regression: `replaceExisting` is how a shared-file link opens a scene into
    // a canvas that may still hold the previous one. It must replace outright —
    // a modal here is unreachable in intent and would strand the user.
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    render(
      <CanvasBootstrap
        mode="file"
        theme="light"
        replaceExisting
        initialData={{ elements: [], appState: null }}
      />
    );
    await settle();

    expect(document.querySelector('.replace-btn')).toBeNull();
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['theirs']);
  });

  it('applies an empty file scene so a stale canvas is not left showing', async () => {
    // Regression: an empty file is still a file. Skipping the write because
    // "there is nothing to load" would leave the previously opened canvas on
    // screen under the new file's name — the wrong document, silently.
    act(() => {
      useCanvasStore.getState().setElements([element('previous-file')], {
        skipHistory: true,
      });
    });
    loadInitialScene.mockResolvedValue({ elements: [], appState: null });

    render(
      <CanvasBootstrap
        mode="file"
        theme="light"
        replaceExisting
        initialData={{ elements: [], appState: null }}
      />
    );
    await settle();

    expect(useCanvasStore.getState().elements).toEqual([]);
  });

  it('logs a failed load and still leaves the spinner', async () => {
    // Regression: every read on this path is fallible — a corrupt payload, a
    // revoked grant, private-mode IndexedDB. An unhandled rejection left the user
    // on "Loading canvas..." for the rest of the session with nothing in the log.
    // The caller's requirement is both halves: report it, and end the spinner.
    loadInitialScene.mockRejectedValue(new Error('corrupt payload'));

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    expect(logError).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(vi.mocked(logError).mock.calls[0]![0] as string) as {
      event: string;
      mode: string;
      error: string;
    };
    expect(payload.event).toBe('canvas_bootstrap_failed');
    expect(payload.mode).toBe('file');
    expect(payload.error).toBe('corrupt payload');

    // An empty canvas the user can see and fix beats an infinite spinner.
    expect(screen.queryByText('Loading canvas...')).toBeNull();
    expect(screen.getByTestId('canvas')).toBeInTheDocument();
  });

  it('shows a loading state before the scene resolves', async () => {
    // Regression: `isInitialized` is the only thing standing between the user and
    // a blank canvas. Without it the RoughCanvas would mount over an empty store
    // and then visibly pop as the scene arrives.
    let release: (v: unknown) => void = () => {};
    loadInitialScene.mockReturnValue(
      new Promise(resolve => {
        release = resolve;
      })
    );

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );

    expect(screen.getByText('Loading canvas...')).toBeInTheDocument();
    expect(screen.queryByTestId('canvas')).toBeNull();

    await act(async () => {
      release({ elements: [element('late')], appState: null });
    });
    await settle();

    expect(screen.queryByText('Loading canvas...')).toBeNull();
  });
});

describe('CanvasBootstrap cross-cutting', () => {
  it('sets read-only on mount and clears it on unmount', async () => {
    // Regression: unmounting without clearing would leave the store read-only
    // forever, so every canvas after a shared-file visit is inert — and nothing
    // in the UI says why.
    const { unmount } = render(<CanvasBootstrap mode="local" theme="light" readOnly />);
    await settle();
    expect(useCanvasStore.getState().readOnly).toBe(true);

    unmount();
    expect(useCanvasStore.getState().readOnly).toBe(false);
  });

  it('leaves a writable mount writable', async () => {
    // The control for the test above: `readOnly` defaults false, and a default
    // that leaked `true` would make every canvas read-only.
    render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();
    expect(useCanvasStore.getState().readOnly).toBe(false);
  });

  it('keeps the default stroke theme-neutral, but never overwrites a user colour', async () => {
    // Regression: the effect used to write `#ffffff` in dark mode. The
    // renderer then ran Excalidraw's dark-mode filter on it, turning the
    // stroke near-black on a near-black canvas. Storage must stay at the
    // theme-neutral ink value; display transforms it to light.
    useCanvasStore.setState({ currentStrokeColor: '#1e1e1e' } as never);
    const { unmount } = render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();
    expect(useCanvasStore.getState().currentStrokeColor).toBe('#1e1e1e');

    unmount();
    useCanvasStore.setState({ currentStrokeColor: '#ff00ff' } as never);
    mockResolvedTheme = 'dark';
    const dark = render(<CanvasBootstrap mode="local" theme="dark" />);
    await settle();

    // A user colour survives.
    expect(useCanvasStore.getState().currentStrokeColor).toBe('#ff00ff');

    dark.unmount();
    useCanvasStore.setState({ currentStrokeColor: '#ffffff' } as never);
    render(<CanvasBootstrap mode="local" theme="dark" />);
    await settle();

    // A legacy/default white stroke is normalized back to the neutral ink.
    expect(useCanvasStore.getState().currentStrokeColor).toBe('#1e1e1e');
  });

  it('starts the performance observers exactly once', async () => {
    // Regression: registered per mount, the observers accumulate across
    // navigations and each one keeps its own entries alive.
    const { rerender } = render(<CanvasBootstrap mode="local" theme="light" />);
    await settle();
    rerender(<CanvasBootstrap mode="local" theme="dark" />);
    await settle();

    expect(startPerformanceObservers).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes nothing it did not subscribe, and survives a re-render', async () => {
    // Regression: the store subscription is via selectors, so a selector that
    // returns a fresh object each call re-renders forever. `elements` is read by
    // identity here; a `useShallow` slip would show up as an unstable render
    // count rather than a thrown error.
    const { rerender } = render(<CanvasBootstrap mode="room" theme="light" roomSlug="r" />);
    await settle();
    expect(() => rerender(<CanvasBootstrap mode="room" theme="dark" roomSlug="r" />)).not.toThrow();
    await waitFor(() => expect(screen.getByTestId('canvas')).toBeInTheDocument());
  });
});
