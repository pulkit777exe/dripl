import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Menu } from '@/components/canvas/Menu';
import { useCanvasStore } from '@/lib/store';

const themeState = vi.hoisted(() => ({ theme: 'light' as string, setTheme: vi.fn() }));

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: themeState.theme, setTheme: themeState.setTheme }),
}));

type MenuProps = React.ComponentProps<typeof Menu>;

function defaults(overrides: Partial<MenuProps> = {}): MenuProps {
  return {
    isOpen: true,
    activeLanguage: 'en',
    onClose: vi.fn(),
    ...overrides,
  };
}

function shell(): HTMLElement {
  const node = document.querySelector('.t-dropdown') as HTMLElement | null;
  if (!node) throw new Error('the menu shell was not rendered');
  return node;
}

beforeEach(() => {
  themeState.theme = 'light';
  themeState.setTheme.mockClear();
  useCanvasStore.setState({ canvasBackground: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Menu open state classes', () => {
  it('carries is-open while open and neither class once closed', () => {
    const props = defaults();
    const { rerender } = render(<Menu {...props} />);

    expect(shell()).toHaveClass('is-open');
    expect(shell()).not.toHaveClass('is-closing');

    rerender(<Menu {...props} isOpen={false} />);

    expect(shell()).toHaveClass('is-closing');
    expect(shell()).not.toHaveClass('is-open');
  });

  it('keeps the shell mounted through the whole close', () => {
    const props = defaults();
    const { rerender } = render(<Menu {...props} />);
    expect(document.querySelectorAll('.t-dropdown')).toHaveLength(1);

    rerender(<Menu {...props} isOpen={false} />);
    expect(document.querySelectorAll('.t-dropdown')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Open/ })).toBeInTheDocument();
  });

  it('declares its transform origin', () => {
    render(<Menu {...defaults()} />);

    expect(shell()).toHaveAttribute('data-origin', 'top-left');
  });
});

describe('Menu closing timer', () => {
  it('clears the closing class after the close duration', async () => {
    const props = defaults();
    const { rerender } = render(<Menu {...props} />);

    rerender(<Menu {...props} isOpen={false} />);
    expect(shell()).toHaveClass('is-closing');

    await waitFor(() => expect(shell()).not.toHaveClass('is-closing'), { timeout: 2000 });
    expect(shell()).not.toHaveClass('is-open');
    expect(shell().className.trim()).not.toContain('is-open');
  });

  it('cancels the close timer on unmount', () => {
    vi.useFakeTimers();
    try {
      const props = defaults();
      const { unmount } = render(<Menu {...props} />);

      unmount();
      expect(vi.getTimerCount()).toBe(0);

      const second = render(<Menu {...props} />);
      second.rerender(<Menu {...props} isOpen={false} />);
      expect(vi.getTimerCount()).toBe(1);

      second.unmount();

      expect(vi.getTimerCount()).toBe(0);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a 150ms close when the duration token is absent', () => {
    vi.useFakeTimers();
    try {
      const props = defaults();
      const { rerender } = render(<Menu {...props} />);

      expect(
        getComputedStyle(document.documentElement).getPropertyValue('--dropdown-close-dur')
      ).toBe('');

      rerender(<Menu {...props} isOpen={false} />);
      expect(vi.getTimerCount()).toBe(1);

      act(() => {
        vi.advanceTimersByTime(149);
      });
      expect(shell()).toHaveClass('is-closing');

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(shell()).not.toHaveClass('is-closing');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the pending close when re-opened', async () => {
    const props = defaults();
    const { rerender } = render(<Menu {...props} />);

    rerender(<Menu {...props} isOpen={false} />);
    expect(shell()).toHaveClass('is-closing');

    rerender(<Menu {...props} isOpen />);
    expect(shell()).toHaveClass('is-open');
    expect(shell()).not.toHaveClass('is-closing');

    await new Promise(resolve => setTimeout(resolve, 250));
    expect(shell()).toHaveClass('is-open');
  });

  it('does not arm the closing class when it mounts already closed', () => {
    render(<Menu {...defaults({ isOpen: false })} />);

    expect(document.querySelectorAll('.t-dropdown')).toHaveLength(1);
    expect(shell()).not.toHaveClass('is-closing');
    expect(shell()).not.toHaveClass('is-open');
  });
});

describe('Menu outside-click listener lifecycle', () => {
  it('removes the exact outside-click listener it registered', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');

    const props = defaults();
    const { unmount } = render(<Menu {...props} />);

    const registered = addSpy.mock.calls.find(([type]) => type === 'mousedown');
    expect(registered).toBeDefined();

    unmount();

    const removed = removeSpy.mock.calls.filter(([type]) => type === 'mousedown');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.[1]).toBe(registered?.[1]);
  });

  it('stops reacting to outside clicks once closed', () => {
    const onClose = vi.fn();
    const props = defaults({ onClose });
    const { rerender } = render(<Menu {...props} />);

    const outside = document.createElement('div');
    document.body.appendChild(outside);

    fireEvent.mouseDown(outside);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<Menu {...props} isOpen={false} />);
    fireEvent.mouseDown(outside);

    expect(onClose).toHaveBeenCalledTimes(1);
    outside.remove();
  });

  it('swaps the listener when the close handler changes', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');

    const first = defaults({ onClose: vi.fn() });
    const { rerender } = render(<Menu {...first} />);
    const firstRegistration = addSpy.mock.calls.find(([type]) => type === 'mousedown');
    const removeBefore = removeSpy.mock.calls.filter(([type]) => type === 'mousedown').length;

    const second = defaults({ onClose: vi.fn() });
    rerender(<Menu {...second} />);

    const removals = removeSpy.mock.calls.filter(([type]) => type === 'mousedown');
    expect(removals.length).toBeGreaterThan(removeBefore);
    expect(removals[removals.length - 1]?.[1]).toBe(firstRegistration?.[1]);
    expect(addSpy.mock.calls.filter(([type]) => type === 'mousedown').length).toBe(2);
  });

  it('ignores mousedown originating inside the menu', () => {
    const onClose = vi.fn();
    render(<Menu {...defaults({ onClose })} />);

    fireEvent.mouseDown(screen.getByRole('button', { name: /Open/ }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops click and mousedown from the shell reaching an ancestor', () => {
    const onAncestorClick = vi.fn();
    const onAncestorMouseDown = vi.fn();
    render(
      <div onClick={onAncestorClick} onMouseDown={onAncestorMouseDown}>
        <Menu {...defaults()} />
      </div>
    );

    const sibling = document.createElement('button');
    document.body.appendChild(sibling);
    const wrapper = shell().parentElement as HTMLElement;
    wrapper.insertBefore(sibling, shell());
    fireEvent.click(sibling);
    fireEvent.mouseDown(sibling);
    expect(onAncestorClick).toHaveBeenCalledTimes(1);
    expect(onAncestorMouseDown).toHaveBeenCalledTimes(1);

    onAncestorClick.mockClear();
    onAncestorMouseDown.mockClear();

    fireEvent.click(shell());
    fireEvent.mouseDown(shell());

    expect(onAncestorClick).not.toHaveBeenCalled();
    expect(onAncestorMouseDown).not.toHaveBeenCalled();
    sibling.remove();
  });
});

describe('Menu items with no handler', () => {
  it('closes the menu when an item has no handler', () => {
    const onClose = vi.fn();
    render(<Menu {...defaults({ onClose })} />);

    fireEvent.click(screen.getByRole('button', { name: /Open/ }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the menu open when the item handles itself', () => {
    const onClose = vi.fn();
    render(<Menu {...defaults({ onClose, onOpenFile: vi.fn() })} />);

    fireEvent.click(screen.getByRole('button', { name: /Open/ }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes for every item whose optional handler is omitted', () => {
    const onClose = vi.fn();
    render(<Menu isOpen onClose={onClose} />);

    for (const name of [
      /Open/,
      /Save to/,
      /Export image/,
      /Live collaboration/,
      /Command palette/,
      /Find on canvas/,
      /Help/,
      /Reset the canvas/,
    ]) {
      fireEvent.click(screen.getByRole('button', { name }));
    }

    expect(onClose).toHaveBeenCalledTimes(8);
  });
});

describe('Menu item hover styling', () => {
  it('tints an item on hover and clears it on leave', () => {
    render(<Menu {...defaults()} />);

    const item = screen.getByRole('button', { name: /Open/ });
    expect(item.style.backgroundColor).toBe('');

    fireEvent.mouseEnter(item);
    expect(item.style.backgroundColor).toBe('var(--color-panel-menu-active)');

    fireEvent.mouseLeave(item);
    expect(item.style.backgroundColor).toBe('transparent');
  });

  it('tints an external link on hover and clears it on leave', () => {
    render(<Menu {...defaults()} />);

    const link = screen.getByRole('link', { name: /GitHub/ });
    expect(link.style.backgroundColor).toBe('');

    fireEvent.mouseEnter(link);
    expect(link.style.backgroundColor).toBe('var(--color-panel-menu-active)');

    fireEvent.mouseLeave(link);
    expect(link.style.backgroundColor).toBe('transparent');
  });

  it('colours the danger item with the destructive token in both places', () => {
    render(<Menu {...defaults()} />);

    const reset = screen.getByRole('button', { name: /Reset the canvas/ });
    expect(reset.style.color).toBe('var(--color-destructive)');

    const iconWrapper = reset.firstElementChild as HTMLElement;
    expect(iconWrapper.style.color).toBe('var(--color-destructive)');

    const open = screen.getByRole('button', { name: /Open/ });
    expect(open.style.color).toBe('var(--color-foreground)');
    expect((open.firstElementChild as HTMLElement).style.color).toBe(
      'var(--color-muted-foreground)'
    );
  });

  it('renders a shortcut hint only for the items that declare one', () => {
    render(<Menu {...defaults()} />);

    expect(screen.getByText('Ctrl+O')).toBeInTheDocument();
    expect(screen.getByText('Ctrl+Shift+E')).toBeInTheDocument();
    expect(screen.getByText('Ctrl+/')).toBeInTheDocument();
    expect(screen.getByText('Ctrl+F')).toBeInTheDocument();
    expect(screen.getByText('?')).toBeInTheDocument();

    const save = screen.getByRole('button', { name: /Save to/ });
    expect(save.textContent).toBe('Save to…');
  });

  it('renders the group dividers as inert elements', () => {
    render(<Menu {...defaults()} />);

    const dividers = Array.from(document.querySelectorAll<HTMLElement>('div.h-px.my-1\\.5'));
    expect(dividers.length).toBeGreaterThanOrEqual(3);
    for (const divider of dividers) {
      expect(divider.tagName).toBe('DIV');
      expect(divider).not.toHaveAttribute('tabindex');
      expect(divider).toHaveAttribute('style', expect.stringContaining('background-color'));
    }
  });
});

describe('Menu mount gating', () => {
  it('highlights no theme chip in the server render, before the mount effect', () => {
    themeState.theme = 'light';
    const markup = renderToStaticMarkup(<Menu {...defaults()} />);

    expect(markup).toContain('data-origin="top-left"');
    const buttons = Array.from(
      document
        .createElement('div')
        .appendChild(Object.assign(document.createElement('div'), { innerHTML: markup }))
        .querySelectorAll('button')
    ).filter(b => /theme$/.test(b.getAttribute('aria-label') ?? ''));
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expect(button.style.backgroundColor).not.toBe('var(--color-primary)');
    }
  });

  it('does not highlight a theme chip before the mount effect runs', async () => {
    themeState.theme = 'light';
    render(<Menu {...defaults()} />);

    const light = screen.getByRole('button', { name: 'light theme' });
    expect(light).toBeInTheDocument();
    await waitFor(() => expect(light.style.backgroundColor).toBe('var(--color-primary)'));
    expect(screen.getByRole('button', { name: 'dark theme' }).style.backgroundColor).toBe('');
  });

  it('seeds the custom colour input from the theme default', () => {
    themeState.theme = 'dark';
    const { unmount } = render(<Menu {...defaults()} />);
    const dark = screen.getByLabelText('Custom canvas background') as HTMLInputElement;
    expect(dark.value).toBe('#1c1a17');
    unmount();

    themeState.theme = 'light';
    const light = render(<Menu {...defaults()} />);
    expect((light.container.querySelector('input[type="color"]') as HTMLInputElement).value).toBe(
      '#f0ede6'
    );
  });

  it('marks the preset matching a lowercase stored value as pressed', () => {
    useCanvasStore.setState({ canvasBackground: '#1c1a17' });
    render(<Menu {...defaults()} />);

    expect(screen.getByRole('button', { name: 'Canvas background #1C1A17' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Canvas background #FFFFFF' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('prefers a stored background over the dark theme default', () => {
    themeState.theme = 'dark';
    useCanvasStore.setState({ canvasBackground: '#123456' });
    render(<Menu {...defaults()} />);

    expect((screen.getByLabelText('Custom canvas background') as HTMLInputElement).value).toBe(
      '#123456'
    );
  });

  it('highlights the system chip when the resolved theme is system', () => {
    themeState.theme = 'system';
    render(<Menu {...defaults()} />);

    expect(screen.getByRole('button', { name: 'system theme' }).style.backgroundColor).toBe(
      'var(--color-primary)'
    );
    expect(screen.getByRole('button', { name: 'light theme' }).style.backgroundColor).toBe('');
    expect(screen.getByRole('button', { name: 'dark theme' }).style.backgroundColor).toBe('');
  });

  it('defaults the language select to English', () => {
    render(<Menu isOpen onClose={vi.fn()} />);

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('en');
    expect(select).toHaveValue('en');
  });
});
