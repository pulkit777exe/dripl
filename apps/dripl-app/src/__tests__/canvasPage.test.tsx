import { useEffect } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';

const router = { replace: vi.fn(), push: vi.fn() };
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => mockSearchParams,
}));

vi.mock('next/dynamic', () => ({ default: () => () => null }));

vi.mock('@/components/canvas/CanvasToolbar', () => ({ CanvasToolbar: () => null }));
vi.mock('@/components/canvas/CanvasControls', () => ({ CanvasControls: () => null }));
vi.mock('@/components/canvas/TopBar', () => ({ TopBar: () => null }));
vi.mock('@/components/canvas/HelpModal', () => ({
  default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="help-modal">
        <button onClick={onClose}>close-help</button>
      </div>
    ) : null,
}));
let sceneReady = true;
vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: ({ onSceneLoaded }: { onSceneLoaded: () => void }) => {
    useEffect(() => {
      if (sceneReady) onSceneLoaded();
    }, [onSceneLoaded]);
    return null;
  },
}));
vi.mock('@/components/canvas/CanvasErrorBoundary', () => ({
  CanvasErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ effectiveTheme: mockTheme, isDark: mockTheme === 'dark' }),
}));

vi.mock('@/app/context/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, token: mockToken }),
}));

vi.mock('@/utils/localCanvasStorage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/localCanvasStorage')>()),
  saveLocalCanvasToStorage: (...args: unknown[]) => saveLocalCanvasToStorage(...args),
}));

vi.mock('@/components/ui/ErrorState', () => ({
  LoadingState: () => <div data-testid="loading" />,
  WarningBanner: (props: {
    message: string;
    onDismiss: () => void;
    action?: { label: string; onClick: () => void };
  }) => (
    <div data-testid="warning">
      <span>{props.message}</span>
      <button onClick={props.onDismiss}>dismiss-warning</button>
      {props.action && <button onClick={props.action.onClick}>{props.action.label}</button>}
    </div>
  ),
  ErrorState: (props: {
    title: string;
    message: string;
    onRetry: () => void;
    onDismiss: () => void;
  }) => (
    <div data-testid="error-state">
      <h2>{props.title}</h2>
      <span>{props.message}</span>
      <button onClick={props.onRetry}>retry</button>
      <button onClick={props.onDismiss}>dismiss-error</button>
    </div>
  ),
}));

import { useCanvasStore } from '@/lib/store';
import CanvasPage from '@/app/canvas/page';

let mockUser: { id: string } | null = null;
let mockToken: string | null = null;
let mockTheme: 'light' | 'dark' = 'light';

const fetchMock = vi.fn();
const saveLocalCanvasToStorage = vi.fn();
const realSetItem = Storage.prototype.setItem;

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

function payloadOf(elements: DriplElement[]): string {
  return JSON.stringify(elements);
}

beforeEach(() => {
  vi.clearAllMocks();
  router.replace.mockReset();
  router.push.mockReset();
  mockSearchParams = new URLSearchParams();
  mockUser = null;
  mockToken = null;
  mockTheme = 'light';
  sceneReady = true;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  localStorage.clear();
  useCanvasStore.setState({
    elements: [],
    selectedIds: new Set<string>(),
    panX: 0,
    panY: 0,
    userId: null,
    zoom: 1,
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/canvas identity', () => {
  it('prefers the signed-in user id', async () => {
    mockUser = { id: 'user-1' };
    render(<CanvasPage />);

    await waitFor(() => expect(useCanvasStore.getState().userId).toBe('user-1'));
  });

  it('uses a local anonymous id while the user profile is unavailable', async () => {
    mockToken = 'tok-abc';
    render(<CanvasPage />);

    await waitFor(() => expect(useCanvasStore.getState().userId).toBeTruthy());
    expect(useCanvasStore.getState().userId).toBe(localStorage.getItem('dripl_anon_id'));
    expect(useCanvasStore.getState().userId).not.toBe(mockToken);
  });

  it('reuses a stored anonymous id rather than minting a new one', async () => {
    localStorage.setItem('dripl_anon_id', 'anon-existing');
    render(<CanvasPage />);

    await waitFor(() => expect(useCanvasStore.getState().userId).toBe('anon-existing'));
  });

  it('stores a newly minted anonymous id so the next load reuses it', async () => {
    render(<CanvasPage />);

    await waitFor(() => expect(useCanvasStore.getState().userId).toBeTruthy());
    const minted = useCanvasStore.getState().userId!;

    expect(localStorage.getItem('dripl_anon_id')).toBe(minted);
  });
});

describe('/canvas help affordances', () => {
  it('opens help on "?" and leaves Ctrl+/ to the command palette', async () => {
    render(<CanvasPage />);

    await act(async () => {
      fireEvent.keyDown(window, { key: '?' });
    });
    expect(screen.getByTestId('help-modal')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('close-help'));
    });
    expect(screen.queryByTestId('help-modal')).toBeNull();

    await act(async () => {
      fireEvent.keyDown(window, { key: '/', ctrlKey: true });
    });
    expect(screen.queryByTestId('help-modal')).toBeNull();
  });

  it('opens help from the in-page Help button', async () => {
    render(<CanvasPage />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    });

    expect(screen.getByTestId('help-modal')).toBeInTheDocument();
  });

  it('closes help again', async () => {
    render(<CanvasPage />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    });

    await act(async () => {
      fireEvent.click(screen.getByText('close-help'));
    });

    expect(screen.queryByTestId('help-modal')).toBeNull();
  });

  it('opens help from the dripl:open-help event', async () => {
    render(<CanvasPage />);

    await act(async () => {
      window.dispatchEvent(new Event('dripl:open-help'));
    });

    expect(screen.getByTestId('help-modal')).toBeInTheDocument();
  });

  it('removes both window listeners on unmount', async () => {
    const removed: string[] = [];
    const realRemove = window.removeEventListener;
    const spy = vi.spyOn(window, 'removeEventListener').mockImplementation(function (
      type: string,
      listener: EventListenerOrEventListenerObject
    ) {
      removed.push(type);
      realRemove.call(window, type, listener);
    });

    try {
      const { unmount } = render(<CanvasPage />);
      unmount();

      expect(removed).toContain('keydown');
      expect(removed).toContain('dripl:open-help');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('/canvas scroll back', () => {
  it('offers the scroll-back control only once the canvas is panned', async () => {
    const { rerender } = render(<CanvasPage />);
    expect(screen.queryByRole('button', { name: 'Scroll back to content' })).toBeNull();

    act(() => {
      useCanvasStore.setState({ panX: 120 } as never);
    });
    rerender(<CanvasPage />);

    expect(screen.getByRole('button', { name: 'Scroll back to content' })).toBeInTheDocument();
  });

  it('resets the pan to the origin, not to the centre', async () => {
    useCanvasStore.setState({ panX: -300, panY: 480 } as never);
    render(<CanvasPage />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Scroll back to content' }));
    });

    const store = useCanvasStore.getState();
    expect(store.panX).toBe(0);
    expect(store.panY).toBe(0);
  });

  it('hides the control again once the pan is reset', async () => {
    useCanvasStore.setState({ panX: 50 } as never);
    const { rerender } = render(<CanvasPage />);
    expect(screen.getByRole('button', { name: 'Scroll back to content' })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Scroll back to content' }));
    });
    rerender(<CanvasPage />);

    expect(screen.queryByRole('button', { name: 'Scroll back to content' })).toBeNull();
  });
});

describe('/canvas storage probe', () => {
  it('stays silent when localStorage works', async () => {
    render(<CanvasPage />);
    await waitFor(() => expect(screen.queryByTestId('warning')).toBeNull());
  });

  it('warns that work will not be saved when localStorage throws', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === '__dripl-storage-test') throw new Error('QuotaExceededError');
      realSetItem.call(this, key, value);
    });
    try {
      render(<CanvasPage />);
      await waitFor(() => expect(screen.getByTestId('warning')).toBeInTheDocument());
      expect(screen.getByText(/Local storage is unavailable/)).toBeInTheDocument();
    } finally {
      setItem.mockRestore();
    }
  });

  it('can dismiss the storage warning', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === '__dripl-storage-test') throw new Error('nope');
      realSetItem.call(this, key, value);
    });
    try {
      render(<CanvasPage />);
      await waitFor(() => expect(screen.getByTestId('warning')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByText('dismiss-warning'));
      });

      expect(screen.queryByTestId('warning')).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });

  it('opens the storage support article in a new tab', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === '__dripl-storage-test') throw new Error('quota');
      realSetItem.call(this, key, value);
    });
    const open = vi.fn();
    vi.stubGlobal('open', open);
    try {
      render(<CanvasPage />);
      await waitFor(() => expect(screen.getByTestId('warning')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByText('Learn more'));
      });

      expect(open).toHaveBeenCalledWith(
        'https://support.google.com/chrome/answer/95647',
        '_blank',
        'noopener,noreferrer'
      );
    } finally {
      setItem.mockRestore();
    }
  });

  it('does not probe storage on a snapshot link', async () => {
    mockSearchParams = new URLSearchParams('snapshot=abc');
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: '[]' }) });

    render(<CanvasPage />);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByTestId('warning')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('/canvas snapshot link', () => {
  function withSnapshot(id = 'snap-1') {
    mockSearchParams = new URLSearchParams(`snapshot=${id}`);
  }

  it('does not fetch when there is no snapshot parameter', async () => {
    render(<CanvasPage />);
    await waitFor(() => expect(useCanvasStore.getState().userId).toBeTruthy());

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prompts before replacing the current canvas, and does not replace yet', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf([element('theirs')]) }),
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    expect(fetchMock).toHaveBeenCalledWith('/api/canvas/snapshots/snap-1', {
      signal: expect.any(AbortSignal),
    });
    expect(useCanvasStore.getState().elements).toEqual([]);
  });

  it('replaces the canvas and clears the selection on confirm', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf([element('theirs'), element('also-theirs')]) }),
    });
    act(() => {
      useCanvasStore.setState({
        elements: [element('mine')],
        selectedIds: new Set(['mine']),
      } as never);
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    await act(async () => {
      fireEvent.click(screen.getByText('Load'));
    });

    const store = useCanvasStore.getState();
    expect(store.elements.map(e => e.id).sort()).toEqual(['also-theirs', 'theirs']);
    expect(store.selectedIds).toEqual(new Set());
    expect(saveLocalCanvasToStorage).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/canvas');
  });

  it('leaves the current canvas and its persistence untouched on cancel', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf([element('theirs')]) }),
    });
    act(() => {
      useCanvasStore.setState({ elements: [element('mine')] } as never);
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    await act(async () => {
      fireEvent.click(screen.getByText('Cancel'));
    });

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);
    expect(saveLocalCanvasToStorage).not.toHaveBeenCalled();
    expect(screen.queryByText('Load shared canvas?')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/canvas');
  });

  it('refuses a payload with an element type it does not recognise', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        data: JSON.stringify([element('ok'), { ...element('bad'), type: 'not-a-type' }]),
      }),
    });
    act(() => {
      useCanvasStore.setState({ elements: [element('mine')] } as never);
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    await act(async () => {
      fireEvent.click(screen.getByText('Load'));
    });

    expect(screen.getByTestId('error-state')).toBeInTheDocument();
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);
  });

  it('refuses a payload over the scene element cap', async () => {
    withSnapshot();
    const oversized = Array.from({ length: 5001 }, (_, i) => element(`e${i}`));
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf(oversized) }),
    });
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    await act(async () => {
      fireEvent.click(screen.getByText('Load'));
    });

    expect(screen.getByTestId('error-state')).toBeInTheDocument();
    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['mine']);
  });

  it('refuses a payload that is not JSON', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: 'this is not json' }),
    });

    render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    await act(async () => {
      fireEvent.click(screen.getByText('Load'));
    });

    expect(screen.getByTestId('error-state')).toBeInTheDocument();
  });

  it('reports an expired or unknown snapshot link', async () => {
    withSnapshot('gone');
    fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });

    render(<CanvasPage />);

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument());
    expect(screen.getByText(/invalid or has expired/)).toBeInTheDocument();
    expect(screen.queryByText('Load shared canvas?')).toBeNull();
  });

  it('reports a snapshot request that fails outright', async () => {
    withSnapshot();
    fetchMock.mockRejectedValue(new Error('network down'));

    render(<CanvasPage />);

    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument());
    expect(screen.getByText(/shared canvas could not be loaded/)).toBeInTheDocument();
  });

  it('lets the user dismiss a failed snapshot, returning to a clean canvas URL', async () => {
    withSnapshot('gone');
    fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });

    render(<CanvasPage />);
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByText('dismiss-error'));
    });

    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/canvas');
  });

  it('retries a failed snapshot by reloading, clearing the error first', async () => {
    withSnapshot('gone');
    fetchMock.mockResolvedValue({ ok: false, status: 404, json: async () => ({}) });

    render(<CanvasPage />);
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeInTheDocument());

    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, reload },
    });
    try {
      await act(async () => {
        fireEvent.click(screen.getByText('retry'));
      });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('resolves the snapshot once, not on every re-render', async () => {
    withSnapshot();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf([element('theirs')]) }),
    });

    const { rerender } = render(<CanvasPage />);
    await screen.findByText('Load shared canvas?');

    rerender(<CanvasPage />);
    rerender(<CanvasPage />);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('loads a snapshot that arrives after a plain /canvas mount', async () => {
    mockSearchParams = new URLSearchParams();
    const { rerender } = render(<CanvasPage />);
    await waitFor(() => expect(useCanvasStore.getState().userId).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();

    mockSearchParams = new URLSearchParams('snapshot=late');
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: payloadOf([element('theirs')]) }),
    });
    rerender(<CanvasPage />);

    await screen.findByText('Load shared canvas?');
    expect(fetchMock).toHaveBeenCalledWith('/api/canvas/snapshots/late', {
      signal: expect.any(AbortSignal),
    });
  });

  it('does not refetch on a re-render with no snapshot parameter', async () => {
    mockSearchParams = new URLSearchParams();
    const { rerender } = render(<CanvasPage />);
    await waitFor(() => expect(useCanvasStore.getState().userId).toBeTruthy());

    rerender(<CanvasPage />);
    rerender(<CanvasPage />);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads a new snapshot and ignores a stale response after navigation', async () => {
    withSnapshot('first');
    let resolveFirst: (value: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(
      new Promise(resolve => {
        resolveFirst = resolve;
      })
    );
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: payloadOf([element('second')]) }),
    });
    const { rerender } = render(<CanvasPage />);

    withSnapshot('second');
    rerender(<CanvasPage />);
    await screen.findByText('Load shared canvas?');
    await act(async () => {
      resolveFirst({ ok: true, json: async () => ({ data: payloadOf([element('first')]) }) });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Load' }));

    expect(useCanvasStore.getState().elements.map(e => e.id)).toEqual(['second']);
  });

  it('waits for local restore before allowing a snapshot to replace the scene', async () => {
    withSnapshot();
    sceneReady = false;
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: '[]' }) });
    const { rerender } = render(<CanvasPage />);
    await screen.findByRole('dialog', { name: 'Load shared canvas?' });
    expect(screen.getByRole('button', { name: 'Load' })).toBeDisabled();

    sceneReady = true;
    rerender(<CanvasPage />);
    expect(screen.getByRole('button', { name: 'Load' })).toBeEnabled();
  });

  it('does not set state after unmounting mid-fetch', async () => {
    withSnapshot();
    let release: (v: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise(resolve => {
        release = resolve;
      })
    );

    const { unmount } = render(<CanvasPage />);
    unmount();

    await act(async () => {
      release({ ok: true, json: async () => ({ data: payloadOf([element('theirs')]) }) });
    });

    expect(screen.queryByText('Load shared canvas?')).toBeNull();
    expect(useCanvasStore.getState().elements).toEqual([]);
  });
});
