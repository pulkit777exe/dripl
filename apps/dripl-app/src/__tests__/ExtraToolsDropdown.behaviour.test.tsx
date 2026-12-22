import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ActiveToolName = 'select' | 'frame' | 'embed' | 'laser';

const mock = vi.hoisted(() => {
  const state = {
    activeTool: 'select' as ActiveToolName,
    setActiveTool: vi.fn(),
    setPendingEmbed: vi.fn(),
  };
  const useCanvasStore = Object.assign(
    (selector: (s: typeof state) => unknown) => selector(state),
    { getState: () => state }
  );
  return { state, useCanvasStore };
});

vi.mock('@/lib/store', () => ({ useCanvasStore: mock.useCanvasStore }));

vi.mock('@/components/canvas/AIGenerateModal', () => ({
  AIGenerateModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div role="dialog" aria-label="AI generate stub">
        <button type="button" onClick={onClose}>
          stub-dismiss-ai
        </button>
      </div>
    ) : null,
}));

vi.mock('@/components/canvas/EmbedUrlModal', () => ({
  EmbedUrlModal: ({
    isOpen,
    onClose,
    onSubmit,
  }: {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (url: string, title?: string) => void;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label="Embed url stub">
        <button type="button" onClick={() => onSubmit('https://example.com', 'Example')}>
          stub-submit-embed
        </button>
        <button type="button" onClick={onClose}>
          stub-dismiss-embed
        </button>
      </div>
    ) : null,
}));

import { ExtraToolsDropdown } from '@/components/canvas/ExtraToolsDropdown';

const trigger = () => screen.getByRole('button', { name: /frame and library tools/i });
const menu = () => screen.queryByRole('menu', { name: /more drawing tools/i });
const open = () => fireEvent.click(trigger());
const frameItem = () => screen.getByRole('menuitem', { name: /^frame tool/i });
const webItem = () => screen.getByRole('menuitem', { name: /^web link/i });
const laserItem = () => screen.getByRole('menuitem', { name: /^laser pointer/i });
const aiItem = () => screen.getByRole('menuitem', { name: /^text to diagram/i });
const mermaidItem = () => screen.getByRole('menuitem', { name: /^mermaid to dripl/i });

function renderWithTool(tool: ActiveToolName, readOnly = false) {
  mock.state.activeTool = tool;
  return render(<ExtraToolsDropdown readOnly={readOnly} />);
}

beforeEach(() => {
  mock.state.activeTool = 'select';
  mock.state.setActiveTool.mockClear();
  mock.state.setPendingEmbed.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ExtraToolsDropdown tool selection', () => {
  it('sets the active tool and closes the menu when the laser tool is chosen', () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.click(laserItem());

    expect(mock.state.setActiveTool).toHaveBeenCalledWith('laser');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the portal menu open when the press starts inside it, then activates the item', () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.mouseDown(frameItem());
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(frameItem());
    expect(mock.state.setActiveTool).toHaveBeenCalledWith('frame');
  });

  it('does not treat a press on the trigger as an outside click', () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.mouseDown(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on a press outside the dropdown and the menu', () => {
    render(<ExtraToolsDropdown />);
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    open();

    fireEvent.mouseDown(outside);

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });

  it('opens the Mermaid importer without unfinished wireframe actions', async () => {
    // Resolve the lazy module before exercising the dropdown under parallel test load.
    await import('@/components/canvas/MermaidImportModal');
    render(<ExtraToolsDropdown />);
    open();

    const mermaid = mermaidItem();
    expect(mermaid).toBeEnabled();
    expect(screen.queryByRole('menuitem', { name: /wireframe to code/i })).not.toBeInTheDocument();

    fireEvent.click(mermaid);

    expect(mock.state.setActiveTool).not.toHaveBeenCalled();
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('dialog', { name: 'Mermaid to Dripl' })).toBeInTheDocument();
  });
});

describe('ExtraToolsDropdown close animation', () => {
  function stubCloseDuration(value: string) {
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) => (name === '--dropdown-close-dur' ? value : ''),
    } as unknown as CSSStyleDeclaration);
  }

  it('keeps the menu mounted for the close duration, then unmounts it', () => {
    vi.useFakeTimers();
    stubCloseDuration('400ms');

    render(<ExtraToolsDropdown />);
    open();
    fireEvent.click(laserItem());

    expect(menu()).toBeInTheDocument();
    expect(menu()).toHaveClass('is-closing');
    expect(menu()).not.toHaveClass('is-open');

    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(menu()).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(menu()).not.toBeInTheDocument();

    vi.restoreAllMocks();
  });

  it('falls back to a non-zero delay when the duration property is unset', () => {
    vi.useFakeTimers();
    stubCloseDuration('');

    render(<ExtraToolsDropdown />);
    open();
    fireEvent.click(laserItem());

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(menu()).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(menu()).not.toBeInTheDocument();

    vi.restoreAllMocks();
  });

  it('clears a pending close timer when the menu is reopened before it fires', () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(window, 'clearTimeout');
    stubCloseDuration('400ms');

    render(<ExtraToolsDropdown />);
    open();
    fireEvent.click(laserItem());
    expect(menu()).toHaveClass('is-closing');

    open();
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(clearSpy).toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(menu()).toBeInTheDocument();

    vi.restoreAllMocks();
  });
});

describe('ExtraToolsDropdown keyboard control', () => {
  it('moves focus into the menu on open and returns it to the trigger on Escape', () => {
    render(<ExtraToolsDropdown />);
    open();

    expect(document.activeElement).toBe(frameItem());

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(trigger());
  });

  it('walks the enabled items with the arrow keys and wraps at both ends', () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(webItem());

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(laserItem());

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: 'Insert from shape library' })
    );

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(aiItem());

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(mermaidItem());

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(frameItem());

    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(mermaidItem());
  });

  it('sends Home and End to the first and last enabled items, skipping disabled ones', () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.keyDown(document, { key: 'End' });
    expect(document.activeElement).toBe(mermaidItem());

    fireEvent.keyDown(document, { key: 'Home' });
    expect(document.activeElement).toBe(frameItem());
  });

  it('consumes the keys it owns and leaves the rest to the canvas', () => {
    render(<ExtraToolsDropdown />);
    open();

    expect(fireEvent.keyDown(document, { key: 'ArrowDown' })).toBe(false);
    expect(fireEvent.keyDown(document, { key: 'Home' })).toBe(false);
    expect(fireEvent.keyDown(document, { key: 'Escape' })).toBe(false);
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');

    open();
    expect(fireEvent.keyDown(document, { key: 'f' })).toBe(true);
    expect(fireEvent.keyDown(document, { key: 'Enter' })).toBe(true);
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('ExtraToolsDropdown listener lifecycle', () => {
  type ListenerTarget = {
    addEventListener: (
      type: string,
      handler: EventListenerOrEventListenerObject,
      options?: unknown
    ) => void;
    removeEventListener: (
      type: string,
      handler: EventListenerOrEventListenerObject,
      options?: unknown
    ) => void;
  };
  function instrument(target: EventTarget, types: string[]) {
    const mutable = target as unknown as ListenerTarget;
    const origAdd = mutable.addEventListener.bind(target);
    const origRemove = mutable.removeEventListener.bind(target);
    const log: Array<{ op: 'add' | 'remove'; type: string; capture: boolean; key: string }> = [];
    const serials = new Map<EventListenerOrEventListenerObject, number>();
    const keyOf = (handler: EventListenerOrEventListenerObject, capture: unknown) => {
      let serial = serials.get(handler);
      if (serial === undefined) {
        serial = serials.size + 1;
        serials.set(handler, serial);
      }
      return `${serial}|${capture === true}`;
    };
    const push = (op: 'add' | 'remove', type: string, handler: never, capture: unknown) => {
      if (!types.includes(type)) return;
      log.push({ op, type, capture: capture === true, key: keyOf(handler, capture) });
    };
    mutable.addEventListener = (type, handler, options) => {
      push('add', type, handler as never, options);
      origAdd(type, handler, options);
    };
    mutable.removeEventListener = (type, handler, options) => {
      push('remove', type, handler as never, options);
      origRemove(type, handler, options);
    };
    return {
      live: (type: string) => {
        const counts = new Map<string, number>();
        for (const entry of log) {
          if (entry.type !== type) continue;
          counts.set(entry.key, (counts.get(entry.key) ?? 0) + (entry.op === 'add' ? 1 : -1));
        }
        return [...counts.values()].filter(count => count > 0).length;
      },
      restore: () => {
        mutable.addEventListener = origAdd;
        mutable.removeEventListener = origRemove;
      },
    };
  }

  it('leaves no document or window listeners behind across repeated open/close cycles', () => {
    const doc = instrument(document, ['mousedown', 'keydown']);
    const win = instrument(window, ['resize', 'scroll']);

    try {
      render(<ExtraToolsDropdown />);
      const baseline = {
        mousedown: doc.live('mousedown'),
        keydown: doc.live('keydown'),
        resize: win.live('resize'),
        scroll: win.live('scroll'),
      };
      expect(baseline).toEqual({ mousedown: 0, keydown: 0, resize: 0, scroll: 0 });

      for (let i = 0; i < 3; i++) {
        open();
        open();
      }

      expect({
        mousedown: doc.live('mousedown'),
        keydown: doc.live('keydown'),
        resize: win.live('resize'),
        scroll: win.live('scroll'),
      }).toEqual(baseline);
    } finally {
      doc.restore();
      win.restore();
    }
  });
});

describe('ExtraToolsDropdown read-only mode', () => {
  it('disables the trigger in read-only mode', () => {
    renderWithTool('select', true);

    expect(trigger()).toBeDisabled();

    open();

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(menu()).not.toBeInTheDocument();
  });

  it('closes an open menu when the component becomes read-only', () => {
    const { rerender } = renderWithTool('select', false);
    open();
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');

    rerender(<ExtraToolsDropdown readOnly />);

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('ExtraToolsDropdown modal hand-off', () => {
  it('opens the embed modal from Web link and hands the submitted url to the store', async () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.click(webItem());

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    const dialog = await screen.findByRole('dialog', { name: /embed url stub/i });

    fireEvent.click(screen.getByText('stub-submit-embed'));

    expect(mock.state.setPendingEmbed).toHaveBeenCalledWith('https://example.com', 'Example');
    expect(mock.state.setActiveTool).toHaveBeenCalledWith('embed');
    expect(dialog).toBeInTheDocument();

    fireEvent.click(screen.getByText('stub-dismiss-embed'));
    expect(screen.queryByRole('dialog', { name: /embed url stub/i })).not.toBeInTheDocument();
  });

  it('opens the AI modal from Text to Diagram and closes it again', async () => {
    render(<ExtraToolsDropdown />);
    open();

    fireEvent.click(aiItem());

    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByRole('dialog', { name: /ai generate stub/i })).toBeInTheDocument();

    fireEvent.click(screen.getByText('stub-dismiss-ai'));
    expect(screen.queryByRole('dialog', { name: /ai generate stub/i })).not.toBeInTheDocument();
  });
});

describe('ExtraToolsDropdown active-tool indicator', () => {
  it('marks the trigger and swaps its icon for each active tool', () => {
    const cases: Array<[ActiveToolName, string, boolean]> = [
      ['select', 'lucide-library', false],
      ['frame', 'lucide-frame', true],
      ['laser', 'lucide-zap', true],
      ['embed', 'lucide-globe', true],
    ];
    const shown: string[] = [];

    for (const [tool, iconClass, pressed] of cases) {
      const { unmount } = renderWithTool(tool);

      expect(trigger()).toHaveAttribute('aria-pressed', String(pressed));
      const icon = trigger().querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon!.classList.contains(iconClass)).toBe(true);
      shown.push(icon!.getAttribute('class') ?? '');
      unmount();
    }

    expect(new Set(shown).size).toBe(cases.length);
  });

  it('highlights the trigger whenever the menu is open', () => {
    renderWithTool('select');
    expect(trigger()).toHaveAttribute('aria-pressed', 'false');
    expect(trigger().style.backgroundColor).toBe('transparent');

    open();

    expect(trigger()).toHaveAttribute('aria-pressed', 'true');
    expect(trigger().style.backgroundColor).toBe('var(--color-tool-active-bg)');
  });
});

describe('ExtraToolsDropdown positioning', () => {
  const originalWidth = window.innerWidth;
  const originalHeight = window.innerHeight;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: originalWidth,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: originalHeight,
      configurable: true,
    });
  });

  it('opens above a low trigger and caps the scrollable menu when it opens below', () => {
    Object.defineProperty(window, 'innerWidth', { value: 320, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 300, configurable: true });

    let rect = { top: 255, bottom: 295, right: 315 };
    const rectSpy = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(() => rect as DOMRect);

    try {
      render(<ExtraToolsDropdown />);
      open();

      expect(menu()).toHaveStyle({ bottom: '53px', right: '8px', maxHeight: '239px' });
      expect(menu()).toHaveAttribute('data-origin', 'bottom-right');

      rect = { top: 56, bottom: 100, right: 200 };
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });

      expect(menu()).toHaveStyle({ top: '108px', right: '24px', maxHeight: '184px' });
      expect(menu()).toHaveAttribute('data-origin', 'top-right');
    } finally {
      rectSpy.mockRestore();
    }
  });
});
