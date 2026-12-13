import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dynamicCalls = vi.hoisted(() => ({ list: [] as Array<{ options: { ssr?: boolean } }> }));

vi.mock('next/dynamic', async () => {
  const React = await vi.importActual<typeof import('react')>('react');

  return {
    default: (
      loader: () => Promise<unknown>,
      options: { ssr?: boolean }
    ): React.FC<Record<string, never>> => {
      dynamicCalls.list.push({ options });
      const Lazy = React.lazy(() =>
        loader().then(mod => ({ default: mod as React.ComponentType }))
      );
      return function DynamicStub(): React.ReactNode {
        return React.createElement(React.Suspense, { fallback: null }, React.createElement(Lazy));
      };
    },
  };
});

vi.mock('@/components/canvas/CommandPalette', () => ({
  CommandPalette: () => <div data-testid="command-palette" />,
}));

const bootstrapProps = vi.hoisted(() => vi.fn<(props: BootstrapShape) => void>());

type BootstrapShape = { mode: string; roomSlug: string; theme: string };

vi.mock('@/components/canvas/CanvasBootstrap', () => ({
  CanvasBootstrap: (props: BootstrapShape) => {
    bootstrapProps(props);
    return <div data-testid="canvas-bootstrap" />;
  },
}));

vi.mock('@/components/canvas/TopBar', () => ({ TopBar: () => <div data-testid="top-bar" /> }));
vi.mock('@/components/canvas/CanvasToolbar', () => ({
  CanvasToolbar: () => <div data-testid="canvas-toolbar" />,
}));
vi.mock('@/components/canvas/CanvasControls', () => ({
  CanvasControls: () => <div data-testid="canvas-controls" />,
}));

vi.mock('@/components/canvas/HelpModal', () => ({
  default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="help-modal">
        <button onClick={onClose}>close-help</button>
      </div>
    ) : null,
}));

const boundaryNames = vi.hoisted(() => ({ seen: [] as string[] }));

vi.mock('@/components/canvas/CanvasErrorBoundary', () => ({
  CanvasErrorBoundary: ({ name, children }: { name: string; children: React.ReactNode }) => {
    boundaryNames.seen.push(name);
    return <>{children}</>;
  },
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({ effectiveTheme: mockTheme }),
}));

import { CanvasRoomRoute } from '@/components/canvas/CanvasRoomRoute';

let mockTheme: 'light' | 'dark' = 'dark';

function spyOnWindowListeners(): {
  added: Array<{ type: string; handler: unknown }>;
  removed: Array<{ type: string; handler: unknown }>;
  restore: () => void;
} {
  const added: Array<{ type: string; handler: unknown }> = [];
  const removed: Array<{ type: string; handler: unknown }> = [];
  const realAdd = window.addEventListener;
  const realRemove = window.removeEventListener;

  const addSpy = vi
    .spyOn(window, 'addEventListener')
    .mockImplementation(function (type, listener, options) {
      added.push({ type, handler: listener });
      realAdd.call(window, type, listener, options);
    });
  const removeSpy = vi
    .spyOn(window, 'removeEventListener')
    .mockImplementation(function (type, listener, options) {
      removed.push({ type, handler: listener });
      realRemove.call(window, type, listener, options);
    });

  return {
    added,
    removed,
    restore: () => {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  boundaryNames.seen.length = 0;
  mockTheme = 'dark';
});

describe('CanvasRoomRoute — what it hands to the canvas', () => {
  it('mounts the bootstrap in room mode with the room id', () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    expect(bootstrapProps).toHaveBeenCalledTimes(1);
    expect(bootstrapProps.mock.calls[0]?.[0]).toMatchObject({
      mode: 'room',
      roomSlug: 'design-review',
    });
  });

  it('passes each room id through rather than a fixed one', () => {
    render(<CanvasRoomRoute roomId="launch-plan" />);

    expect(bootstrapProps.mock.calls[0]?.[0].roomSlug).toBe('launch-plan');
    expect(screen.getByTestId('canvas-bootstrap')).toBeInTheDocument();
  });

  it('passes the resolved theme to the bootstrap', () => {
    mockTheme = 'light';

    render(<CanvasRoomRoute roomId="design-review" />);

    expect(bootstrapProps.mock.calls[0]?.[0].theme).toBe('light');
  });

  it('paints a dark backdrop for the dark theme', () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    expect(screen.getByTestId('canvas-bootstrap').closest('.w-screen')?.className).toContain(
      'bg-[#1A1714]'
    );
  });

  it('paints a light backdrop for the light theme', () => {
    mockTheme = 'light';

    render(<CanvasRoomRoute roomId="design-review" />);

    const backdrop = screen.getByTestId('canvas-bootstrap').closest('.w-screen')?.className;
    expect(backdrop).toContain('bg-[#F5F0E8]');
    expect(backdrop).not.toContain('bg-[#1A1714]');
  });

  it('agrees between the backdrop and the bootstrap theme', () => {
    const { unmount } = render(<CanvasRoomRoute roomId="design-review" />);
    const darkBackdrop = screen
      .getByTestId('canvas-bootstrap')
      .closest('.w-screen')
      ?.className.includes('bg-[#1A1714]');
    unmount();

    mockTheme = 'light';
    render(<CanvasRoomRoute roomId="design-review" />);
    const lightBackdrop = screen
      .getByTestId('canvas-bootstrap')
      .closest('.w-screen')
      ?.className.includes('bg-[#1A1714]');

    expect(darkBackdrop).toBe(true);
    expect(lightBackdrop).toBe(false);
  });

  it('mounts the top bar, the toolbar and the zoom controls', () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    expect(screen.getByTestId('top-bar')).toBeInTheDocument();
    expect(screen.getByTestId('canvas-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('canvas-controls')).toBeInTheDocument();
  });
});

describe('CanvasRoomRoute — the lazily loaded command palette', () => {
  it('resolves the palette from its named export', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    await waitFor(() => expect(screen.getByTestId('command-palette')).toBeInTheDocument());
  });

  it('asks for the palette to be excluded from the server render', () => {
    expect(dynamicCalls.list).toHaveLength(1);
    expect(dynamicCalls.list[0]?.options).toEqual({ ssr: false });
  });

  it('wraps the palette in its own error boundary', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    await waitFor(() => expect(screen.getByTestId('command-palette')).toBeInTheDocument());
    expect(boundaryNames.seen).toContain('CommandPalette');
    expect(new Set(boundaryNames.seen).size).toBe(4);
  });

  it('wraps each chrome region separately and leaves the bootstrap unwrapped', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    await waitFor(() => expect(screen.getByTestId('command-palette')).toBeInTheDocument());
    expect(boundaryNames.seen).toEqual([
      'TopBar',
      'CanvasToolbar',
      'CanvasControls',
      'CommandPalette',
    ]);
  });
});

describe('CanvasRoomRoute — the help affordance', () => {
  it('opens help from the floating button', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    expect(screen.queryByTestId('help-modal')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    });

    expect(screen.getByTestId('help-modal')).toBeInTheDocument();
  });

  it('closes help again', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    });

    await act(async () => {
      fireEvent.click(screen.getByText('close-help'));
    });

    expect(screen.queryByTestId('help-modal')).toBeNull();
  });

  it('opens help from the dripl:open-help event', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    expect(screen.queryByTestId('help-modal')).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('dripl:open-help'));
    });

    expect(screen.getByTestId('help-modal')).toBeInTheDocument();
  });

  it('closes the event-opened modal through the modal', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);
    await act(async () => {
      window.dispatchEvent(new Event('dripl:open-help'));
    });

    await act(async () => {
      fireEvent.click(screen.getByText('close-help'));
    });

    expect(screen.queryByTestId('help-modal')).toBeNull();
  });

  it('renders one modal no matter how many times the event fires', async () => {
    render(<CanvasRoomRoute roomId="design-review" />);

    await act(async () => {
      window.dispatchEvent(new Event('dripl:open-help'));
    });
    await act(async () => {
      window.dispatchEvent(new Event('dripl:open-help'));
    });

    expect(screen.getAllByTestId('help-modal')).toHaveLength(1);
  });

  it('removes the very handler it added, exactly once, on unmount', () => {
    const listeners = spyOnWindowListeners();
    try {
      const { unmount } = render(<CanvasRoomRoute roomId="design-review" />);

      const added = listeners.added.filter(entry => entry.type === 'dripl:open-help');
      expect(added).toHaveLength(1);

      unmount();

      const removed = listeners.removed.filter(entry => entry.type === 'dripl:open-help');
      expect(removed).toHaveLength(1);
      expect(removed[0]?.handler).toBe(added[0]?.handler);
    } finally {
      listeners.restore();
    }
  });

  it('leaves no open-help subscription behind after repeated mounts', () => {
    const listeners = spyOnWindowListeners();
    try {
      for (let i = 0; i < 3; i += 1) {
        const { unmount } = render(<CanvasRoomRoute roomId="design-review" />);
        unmount();
      }

      const added = listeners.added.filter(entry => entry.type === 'dripl:open-help');
      const removed = listeners.removed.filter(entry => entry.type === 'dripl:open-help');

      expect(added).toHaveLength(3);
      expect(removed).toHaveLength(3);
      added.forEach((entry, index) => {
        expect(removed[index]?.handler).toBe(entry.handler);
      });
    } finally {
      listeners.restore();
    }
  });

  it('subscribes while mounted and only unsubscribes on unmount', () => {
    const listeners = spyOnWindowListeners();
    try {
      render(<CanvasRoomRoute roomId="design-review" />);

      expect(listeners.added.filter(entry => entry.type === 'dripl:open-help')).toHaveLength(1);
      expect(listeners.removed.filter(entry => entry.type === 'dripl:open-help')).toHaveLength(0);
    } finally {
      listeners.restore();
    }
  });

  it('adds exactly one window listener, and it is the help event', () => {
    const listeners = spyOnWindowListeners();
    try {
      render(<CanvasRoomRoute roomId="design-review" />);

      expect(listeners.added.map(entry => entry.type)).toEqual(['dripl:open-help']);
    } finally {
      listeners.restore();
    }
  });
});
