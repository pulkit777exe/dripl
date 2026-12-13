import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lazy, Suspense, type ComponentType } from 'react';

const encryption = vi.hoisted(() => ({
  base64ToKey: vi.fn(async (base64: string) => ({ base64 })),
  decrypt: vi.fn(async (_payload: { iv: string; data: string }, _key: unknown) => [] as unknown[]),
}));

vi.mock('@dripl/utils/encryption', () => encryption);

vi.mock('@/components/canvas/CanvasControls', () => ({
  CanvasControls: () => <div data-testid="canvas-controls" />,
}));
vi.mock('@/components/canvas/CanvasToolbar', () => ({
  CanvasToolbar: () => <div data-testid="canvas-toolbar" />,
}));
vi.mock('@/components/canvas/TopBar', () => ({ TopBar: () => <div data-testid="top-bar" /> }));

vi.mock('@/components/button/Spinner', () => ({
  Spinner: ({ className }: { className?: string }) => (
    <div data-testid="spinner" className={className} />
  ),
}));

const bootstrapProps = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));

vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: (props: Record<string, unknown>) => {
    bootstrapProps.current = props;
    return null;
  },
}));

const paletteLoaded = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/components/canvas/CommandPalette', () => ({
  CommandPalette: () => {
    paletteLoaded.count += 1;
    return <div data-testid="command-palette" />;
  },
}));

vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<ComponentType<Record<string, unknown>>>) => {
    const Lazy = lazy(async () => ({ default: await loader() }));
    return function DynamicStub(props: Record<string, unknown>) {
      return (
        <Suspense fallback={null}>
          <Lazy {...props} />
        </Suspense>
      );
    };
  },
}));

const store = vi.hoisted(() => ({
  setElements: vi.fn(),
  setFileMetadata: vi.fn(),
  setSelectedIds: vi.fn(),
  setUserId: vi.fn(),
}));

vi.mock('@/lib/store', () => ({
  useCanvasStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) =>
      selector({
        setElements: store.setElements,
        setFileMetadata: store.setFileMetadata,
        setSelectedIds: store.setSelectedIds,
        setUserId: store.setUserId,
      }),
    { getState: () => ({}) }
  ),
}));

import { SharedCanvasRoute } from '@/components/canvas/SharedCanvasRoute';
import type { SharedCanvasRouteProps } from '@/components/canvas/SharedCanvasRoute';

type Share = SharedCanvasRouteProps['share'];

const ELEMENT = {
  id: 'el-1',
  type: 'rectangle',
  x: 10,
  y: 20,
  width: 100,
  height: 60,
};

const PAYLOAD = { iv: 'aXY=', data: 'Y2lwaGVy' };

function encryptedShare(overrides: Partial<Share> = {}): Share {
  return {
    file: { id: 'file-1', name: 'Shared board', updatedAt: '2026-01-01T00:00:00.000Z' },
    permission: 'view',
    encryptedPayload: PAYLOAD,
    elements: [],
    ...overrides,
  };
}

function setHash(hash: string) {
  window.location.hash = hash;
}

beforeEach(() => {
  vi.clearAllMocks();
  paletteLoaded.count = 0;
  bootstrapProps.current = null;
  encryption.base64ToKey.mockImplementation(async (base64: string) => ({ base64 }));
  encryption.decrypt.mockImplementation(async () => []);
  setHash('');
});

afterEach(() => {
  cleanup();
  setHash('');
});

describe('SharedCanvasRoute: encrypted share decryption', () => {
  it('derives the key from the hash fragment and decrypts the payload', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=aGVsbG8td29ybGQ');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />, { reactStrictMode: true });

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(encryption.base64ToKey).toHaveBeenCalledWith('aGVsbG8td29ybGQ');
    expect(encryption.decrypt).toHaveBeenCalledTimes(1);
    expect(encryption.decrypt.mock.calls[0]?.[0]).toEqual(PAYLOAD);
    const [applied] = store.setElements.mock.calls[0]?.[0] as Array<{ id: string }>;
    expect(applied).toMatchObject({ id: 'el-1' });
  });

  it('never reads the plaintext elements array of an encrypted share', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(
      <SharedCanvasRoute
        token="tok"
        share={encryptedShare({ elements: [{ ...ELEMENT, id: 'should-not-appear' }] })}
      />
    );

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(encryption.decrypt).toHaveBeenCalledTimes(1);
    const [applied] = store.setElements.mock.calls[0]?.[0] as Array<{ id: string }>;
    expect(applied).toMatchObject({ id: 'el-1' });
  });

  it('treats a non-array decryption result as an empty scene', async () => {
    encryption.decrypt.mockImplementation(async () => ({ nope: true }) as unknown as unknown[]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(store.setElements).toHaveBeenCalledWith([], { skipHistory: true });
    expect(screen.queryByText(/invalid elements/i)).not.toBeInTheDocument();
  });

  it('reads the key out of a multi-parameter fragment', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#mode=edit&key=cmVhbC1rZXk%3D%3D&v=2');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(encryption.base64ToKey).toHaveBeenCalledWith('cmVhbC1rZXk==');
  });
});

describe('SharedCanvasRoute: loader failure surfaces', () => {
  it('names the missing key when the fragment has no key parameter', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#mode=view');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() =>
      expect(screen.getByText('Missing encryption key in share URL fragment.')).toBeInTheDocument()
    );
    expect(encryption.base64ToKey).not.toHaveBeenCalled();
    expect(store.setElements).not.toHaveBeenCalled();
  });

  it('loads an empty scene for a plaintext share whose elements are null', async () => {
    render(
      <SharedCanvasRoute
        token="tok"
        share={{
          file: { id: 'file-1', name: 'Empty board', updatedAt: '2026-01-01T00:00:00.000Z' },
          permission: 'view',
          encryptedPayload: null,
          elements: null,
        }}
      />
    );

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(store.setElements).toHaveBeenCalledWith([], { skipHistory: true });
    expect(screen.queryByText(/invalid elements/i)).not.toBeInTheDocument();
  });

  it('does not decrypt for a plaintext share', async () => {
    render(
      <SharedCanvasRoute
        token="tok"
        share={{
          file: { id: 'file-1', name: 'Plain board', updatedAt: '2026-01-01T00:00:00.000Z' },
          permission: 'view',
          encryptedPayload: null,
          elements: [ELEMENT],
        }}
      />
    );

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(encryption.decrypt).not.toHaveBeenCalled();
    expect(encryption.base64ToKey).not.toHaveBeenCalled();
  });

  it('names the missing key when the fragment carries none', async () => {
    setHash('');
    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() =>
      expect(screen.getByText('Missing encryption key in share URL fragment.')).toBeInTheDocument()
    );
    expect(encryption.base64ToKey).not.toHaveBeenCalled();
    expect(store.setElements).not.toHaveBeenCalled();
  });

  it('replaces the canvas with the error message and drops the chrome', async () => {
    encryption.decrypt.mockImplementation(async () => {
      throw new Error('Decryption failed: bad key');
    });
    setHash('#key=wrong');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() => expect(screen.getByText('Decryption failed: bad key')).toBeInTheDocument());
    expect(bootstrapProps.current).toBeNull();
    expect(screen.queryByTestId('spinner')).not.toBeInTheDocument();
  });

  it('rejects a payload whose elements fail schema validation', async () => {
    encryption.decrypt.mockImplementation(async () => [{ id: 'el-1', type: 'not-a-shape' }]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() =>
      expect(screen.getByText('Shared scene contains invalid elements.')).toBeInTheDocument()
    );
    expect(store.setElements).not.toHaveBeenCalled();
  });

  it('rejects a payload larger than the scene capacity but accepts one at it', async () => {
    const atCapacity = Array.from({ length: 5000 }, (_, i) => ({ ...ELEMENT, id: `el-${i}` }));
    encryption.decrypt.mockImplementation(async () => atCapacity);
    setHash('#key=a2V5');

    const { unmount } = render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);
    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    unmount();

    encryption.decrypt.mockImplementation(async () => [
      ...atCapacity,
      { ...ELEMENT, id: 'one-too-many' },
    ]);
    render(<SharedCanvasRoute token="tok" share={encryptedShare({ encryptedPayload: PAYLOAD })} />);

    await waitFor(() =>
      expect(screen.getByText('Shared scene contains invalid elements.')).toBeInTheDocument()
    );
  });

  it('falls back to a generic message for a non-Error rejection', async () => {
    encryption.decrypt.mockImplementation(async () => {
      throw 'string rejection';
    });
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() => expect(screen.getByText('Unable to open share link')).toBeInTheDocument());
  });
});

describe('SharedCanvasRoute: unmount during decryption', () => {
  it('does not apply the scene when the component unmounts mid-decrypt', async () => {
    let releaseDecrypt: () => void = () => undefined;
    encryption.decrypt.mockImplementation(
      () =>
        new Promise<unknown[]>(resolve => {
          releaseDecrypt = () => resolve([ELEMENT]);
        })
    );
    setHash('#key=a2V5');

    const { unmount } = render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);
    await waitFor(() => expect(encryption.decrypt).toHaveBeenCalled());

    unmount();
    releaseDecrypt();
    await Promise.resolve();
    await Promise.resolve();

    expect(store.setElements).not.toHaveBeenCalled();
    expect(store.setFileMetadata).not.toHaveBeenCalled();
    expect(store.setUserId).not.toHaveBeenCalled();
  });

  it('ignores a stale loader rejection after the payload has changed', async () => {
    const deferreds: Array<{ reject: (error: Error) => void; resolve: () => void }> = [];
    let call = 0;
    encryption.decrypt.mockImplementation(() => {
      const index = call++;
      return new Promise<unknown[]>((resolve, reject) => {
        deferreds[index] = { resolve: () => resolve([ELEMENT]), reject };
      });
    });
    setHash('#key=a2V5');

    const first = encryptedShare();
    const { rerender } = render(<SharedCanvasRoute token="tok" share={first} />);
    await waitFor(() => expect(encryption.decrypt).toHaveBeenCalledTimes(1));

    const second: Share = { ...first, encryptedPayload: { iv: 'b3RoZXI=', data: 'ZW5jaHBl' } };
    rerender(<SharedCanvasRoute token="tok" share={second} />);
    await waitFor(() => expect(encryption.decrypt).toHaveBeenCalledTimes(2));

    await act(async () => {
      deferreds[0]?.reject(new Error('stale failure'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText('stale failure')).not.toBeInTheDocument();

    await act(async () => {
      deferreds[1]?.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(store.setElements).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/stale failure|Unable to open share link/)).not.toBeInTheDocument();
  });

  it('does not set error state when decryption rejects after unmount', async () => {
    let rejectDecrypt: (error: Error) => void = () => undefined;
    encryption.decrypt.mockImplementation(
      () =>
        new Promise<unknown[]>((_resolve, reject) => {
          rejectDecrypt = reject;
        })
    );
    setHash('#key=a2V5');

    const { unmount } = render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);
    await waitFor(() => expect(encryption.decrypt).toHaveBeenCalled());

    unmount();
    rejectDecrypt(new Error('late failure'));
    await Promise.resolve();
    await Promise.resolve();

    expect(store.setElements).not.toHaveBeenCalled();
    expect(store.setFileMetadata).not.toHaveBeenCalled();
  });
});

describe('SharedCanvasRoute: permission wiring', () => {
  it('mounts no editing chrome and labels the share view only', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare({ permission: 'view' })} />);

    await waitFor(() => expect(bootstrapProps.current).not.toBeNull());
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(bootstrapProps.current).toMatchObject({ mode: 'room', readOnly: true, theme: 'light' });
    expect(paletteLoaded.count).toBe(0);
    expect(screen.queryByTestId('top-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('canvas-toolbar')).not.toBeInTheDocument();
    expect(screen.getByTestId('canvas-controls')).toBeInTheDocument();
  });

  it('mounts the editing chrome for an edit share', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare({ permission: 'edit' })} />);

    await waitFor(() => expect(screen.getByTestId('top-bar')).toBeInTheDocument());
    expect(screen.getByTestId('canvas-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('canvas-controls')).toBeInTheDocument();
  });

  it('treats an unrecognised permission as view only', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(
      <SharedCanvasRoute
        token="tok"
        share={encryptedShare({
          permission: 'owner' as SharedCanvasRouteProps['share']['permission'],
        })}
      />
    );

    await waitFor(() => expect(bootstrapProps.current).not.toBeNull());
    expect(screen.getByText('View only')).toBeInTheDocument();
    expect(bootstrapProps.current).toMatchObject({ readOnly: true });
  });

  it('lazily loads and mounts the command palette for an edit share', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare({ permission: 'edit' })} />);

    expect(screen.getByText('Shared edit mode · transport is not E2EE')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('command-palette')).toBeInTheDocument());
    expect(paletteLoaded.count).toBeGreaterThan(0);
  });

  it('passes the token and the file-id slug to the canvas bootstrap', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(
      <SharedCanvasRoute
        token="share-token-abc"
        share={encryptedShare({
          permission: 'edit',
          file: { ...encryptedShare().file, id: 'file-77' },
        })}
      />
    );

    await waitFor(() => expect(bootstrapProps.current).not.toBeNull());
    expect(bootstrapProps.current).toMatchObject({
      roomSlug: 'file-77',
      shareToken: 'share-token-abc',
      readOnly: false,
    });
  });
});

describe('SharedCanvasRoute: payload identity gate', () => {
  it('skips the loader entirely when only the file name changes', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    const share = encryptedShare();
    const { rerender } = render(<SharedCanvasRoute token="tok" share={share} />);
    await waitFor(() => expect(store.setElements).toHaveBeenCalledTimes(1));
    expect(encryption.decrypt).toHaveBeenCalledTimes(1);

    const renamed: Share = { ...share, file: { ...share.file, name: 'Renamed board' } };
    rerender(<SharedCanvasRoute token="tok" share={renamed} />);
    rerender(<SharedCanvasRoute token="tok" share={renamed} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(encryption.decrypt).toHaveBeenCalledTimes(1);
    expect(store.setElements).toHaveBeenCalledTimes(1);
  });

  it('reloads when the payload identity changes', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    const { rerender } = render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);
    await waitFor(() => expect(store.setElements).toHaveBeenCalledTimes(1));

    rerender(
      <SharedCanvasRoute
        token="tok"
        share={encryptedShare({ encryptedPayload: { iv: 'b3RoZXI=', data: 'ZW5jaHBoZQ==' } })}
      />
    );

    await waitFor(() => expect(store.setElements).toHaveBeenCalledTimes(2));
    expect(encryption.decrypt).toHaveBeenCalledTimes(2);
  });

  it('resets the selection and stamps file metadata on a successful load', async () => {
    encryption.decrypt.mockImplementation(async () => [ELEMENT]);
    setHash('#key=a2V5');

    render(<SharedCanvasRoute token="tok" share={encryptedShare()} />);

    await waitFor(() => expect(store.setElements).toHaveBeenCalled());
    expect(store.setSelectedIds).toHaveBeenCalledTimes(1);
    const [selected] = store.setSelectedIds.mock.calls[0] as [Set<string>];
    expect(selected).toBeInstanceOf(Set);
    expect(selected.size).toBe(0);
    expect(store.setFileMetadata).toHaveBeenCalledWith('file-1', 'Shared board');
    expect(store.setUserId).toHaveBeenCalledTimes(1);
    const [userId] = store.setUserId.mock.calls[0] as [string];
    expect(userId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
