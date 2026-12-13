import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasToolbar } from '@/components/canvas/CanvasToolbar';
import { useCanvasStore, type ActiveTool } from '@/lib/store';
import type { ComponentProps } from 'react';


type ToolbarProps = ComponentProps<typeof CanvasToolbar>;
const TOOL_IDS: ActiveTool[] = [
  'hand',
  'select',
  'rectangle',
  'diamond',
  'ellipse',
  'arrow',
  'line',
  'freedraw',
  'text',
  'image',
  'eraser',
];

function toolButton(id: ActiveTool) {
  const node = document.getElementById(`tool-btn-${id}`);
  if (!node) throw new Error(`no button for tool ${id}`);
  return node as HTMLButtonElement;
}

function seed(
  overrides: { activeTool?: ActiveTool; toolLocked?: boolean; readOnly?: boolean } = {}
) {
  useCanvasStore.setState({
    activeTool: overrides.activeTool ?? 'select',
    toolLocked: overrides.toolLocked ?? false,
    readOnly: overrides.readOnly ?? false,
  });
}

function renderToolbar(_overrides: Partial<ToolbarProps> = {}) {
  return render(<CanvasToolbar />);
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CanvasToolbar tool selection', () => {
  it('selects a tool on click and marks it pressed', () => {
    renderToolbar();

    fireEvent.click(toolButton('rectangle'));

    expect(useCanvasStore.getState().activeTool).toBe('rectangle');
    expect(toolButton('rectangle')).toHaveAttribute('aria-pressed', 'true');
    expect(toolButton('select')).toHaveAttribute('aria-pressed', 'false');
  });

  it('wires every declared tool to setActiveTool', () => {
    renderToolbar();

    expect(document.querySelectorAll('[id^="tool-btn-"]')).toHaveLength(TOOL_IDS.length);

    for (const id of TOOL_IDS) {
      seed({ activeTool: 'select' });
      fireEvent.click(toolButton(id));
      expect(useCanvasStore.getState().activeTool).toBe(id);
    }
  });

  it('prevents the default action on pointer down', () => {
    renderToolbar();

    const event = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
    });
    toolButton('ellipse').dispatchEvent(event);

    expect(event.cancelable).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it('still selects the tool after preventing the pointer-down default', () => {
    renderToolbar();

    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    toolButton('diamond').dispatchEvent(down);
    fireEvent.click(toolButton('diamond'));

    expect(down.defaultPrevented).toBe(true);
    expect(useCanvasStore.getState().activeTool).toBe('diamond');
  });

  it.each(['touch', 'pen'])('lets %s pointer presses start a native scroll gesture', pointerType => {
    renderToolbar();

    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    toolButton('ellipse').dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves the lock button pointer-down unprevented', () => {
    renderToolbar();

    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    screen.getByRole('button', { name: /lock current tool/i }).dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });
});

describe('CanvasToolbar keyboard navigation', () => {
  it('keeps one tab stop and moves focus without changing the active tool', () => {
    renderToolbar();
    const select = toolButton('select');
    const rectangle = toolButton('rectangle');
    const toolbar = screen.getByRole('toolbar', { name: 'Drawing tools' });

    expect(toolbar.querySelectorAll('button[tabindex="0"]')).toHaveLength(1);
    expect(select.tabIndex).toBe(0);
    select.focus();

    fireEvent.keyDown(select, { key: 'ArrowRight' });
    expect(rectangle).toHaveFocus();
    expect(rectangle.tabIndex).toBe(0);
    expect(select.tabIndex).toBe(-1);
    expect(useCanvasStore.getState().activeTool).toBe('select');

    fireEvent.keyDown(rectangle, { key: 'End' });
    const more = screen.getByRole('button', { name: /frame and library tools/i });
    expect(more).toHaveFocus();
    fireEvent.keyDown(more, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: 'Lock current tool' })).toHaveFocus();
  });

  it('skips disabled buttons and keeps a tab stop when the active tool is disabled', () => {
    seed({ activeTool: 'rectangle', readOnly: true });
    renderToolbar();

    const select = toolButton('select');
    expect(select.tabIndex).toBe(0);
    select.focus();
    fireEvent.keyDown(select, { key: 'ArrowRight' });
    expect(toolButton('hand')).toHaveFocus();

    fireEvent.keyDown(toolButton('hand'), { key: 'End' });
    expect(select).toHaveFocus();
  });
});

describe('CanvasToolbar read-only gate', () => {
  it('disables the mutating tools but keeps hand and select usable', () => {
    seed({ readOnly: true });
    renderToolbar();

    for (const id of TOOL_IDS) {
      const isLive = id === 'hand' || id === 'select';
      expect(toolButton(id).disabled).toBe(!isLive);
    }
  });

  it('still switches to hand and select while read-only', () => {
    seed({ readOnly: true });
    renderToolbar();

    fireEvent.click(toolButton('hand'));
    expect(useCanvasStore.getState().activeTool).toBe('hand');

    fireEvent.click(toolButton('select'));
    expect(useCanvasStore.getState().activeTool).toBe('select');
  });

  it('ignores clicks on the disabled tools', () => {
    seed({ activeTool: 'select', readOnly: true });
    renderToolbar();

    fireEvent.click(toolButton('text'));
    fireEvent.click(toolButton('eraser'));

    expect(useCanvasStore.getState().activeTool).toBe('select');
  });

  it('disables the lock button read-only', () => {
    seed({ readOnly: true, toolLocked: false });
    renderToolbar();

    const lock = screen.getByRole('button', { name: /lock current tool/i });
    expect(lock).toBeDisabled();

    fireEvent.click(lock);
    expect(useCanvasStore.getState().toolLocked).toBe(false);
  });
});

describe('CanvasToolbar lock toggle', () => {
  it('toggles the lock on and back off', () => {
    seed({ toolLocked: false });
    renderToolbar();

    fireEvent.click(screen.getByRole('button', { name: /lock current tool/i }));
    expect(useCanvasStore.getState().toolLocked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /unlock current tool/i }));
    expect(useCanvasStore.getState().toolLocked).toBe(false);
  });

  it('renames and re-presses itself with the lock state', () => {
    seed({ toolLocked: false });
    renderToolbar();

    const locked = screen.getByRole('button', { name: /lock current tool/i });
    expect(locked).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(locked);

    const unlocked = screen.getByRole('button', { name: /^unlock current tool$/i });
    expect(unlocked).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /^lock current tool$/i })).not.toBeInTheDocument();
  });

  it('drives the glyph crossfade from a single data-state attribute', () => {
    seed({ toolLocked: false });
    renderToolbar();

    const swap = () =>
      screen
        .getByRole('button', { name: /lock current tool|unlock current tool/i })
        .querySelector('.t-icon-swap') as HTMLElement;
    expect(swap().dataset.state).toBe('a');

    fireEvent.click(screen.getByRole('button', { name: /lock current tool/i }));

    expect(swap().dataset.state).toBe('b');
  });
});

describe('CanvasToolbar hover styling', () => {
  it('tints an inactive tool on hover and clears it on leave', () => {
    seed({ activeTool: 'select' });
    renderToolbar();

    const inactive = toolButton('line');
    const active = toolButton('select');

    fireEvent.mouseEnter(inactive);
    expect(inactive.style.backgroundColor).toBe('var(--color-tool-hover-bg)');

    fireEvent.mouseLeave(inactive);
    expect(inactive.style.backgroundColor).toBe('transparent');

    expect(active.style.backgroundColor).toBe('var(--color-tool-active-bg)');
    fireEvent.mouseEnter(active);
    fireEvent.mouseLeave(active);
    expect(active.style.backgroundColor).toBe('var(--color-tool-active-bg)');
  });

  it('clears the tint after repeated hovers on the same button', () => {
    seed({ activeTool: 'select' });
    renderToolbar();

    const inactive = toolButton('text');
    fireEvent.mouseEnter(inactive);
    fireEvent.mouseEnter(inactive);
    expect(inactive.style.backgroundColor).toBe('var(--color-tool-hover-bg)');

    fireEvent.mouseLeave(inactive);
    expect(inactive.style.backgroundColor).toBe('transparent');
  });

  it('leaves the previously hovered tool at rest when another is hovered', () => {
    seed({ activeTool: 'select' });
    renderToolbar();

    fireEvent.mouseEnter(toolButton('text'));
    fireEvent.mouseLeave(toolButton('text'));
    fireEvent.mouseEnter(toolButton('line'));

    expect(toolButton('text').style.backgroundColor).toBe('transparent');
    expect(toolButton('line').style.backgroundColor).toBe('var(--color-tool-hover-bg)');
  });

  it('paints the active tool with the active tokens and others with inactive ones', () => {
    seed({ activeTool: 'rectangle' });
    renderToolbar();

    const active = toolButton('rectangle');
    expect(active.style.backgroundColor).toBe('var(--color-tool-active-bg)');
    expect(active.style.color).toBe('var(--color-tool-active-text)');
    expect(active.style.boxShadow).toContain('var(--color-tool-active-shadow)');

    const inactive = toolButton('ellipse');
    expect(inactive.style.backgroundColor).toBe('');
    expect(inactive.style.color).toBe('var(--color-tool-inactive-text)');
    expect(inactive.style.boxShadow).toBe('');
  });
});

describe('CanvasToolbar affordances', () => {
  it('announces the active tool by its table label', () => {
    seed({ activeTool: 'freedraw' });
    const { container } = renderToolbar();

    const live = container.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live).not.toBeNull();
    expect(live).toHaveClass('sr-only');
    expect(live).toHaveTextContent('Freehand tool active');
  });

  it('falls back to the raw tool id when the table has no label', () => {
    seed({ activeTool: 'unlisted-tool' as ActiveTool });
    const { container } = renderToolbar();

    const live = container.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(live).toHaveTextContent('unlisted-tool tool active');
  });

  it('publishes each tool shortcuts for both the tooltip and assistive tech', () => {
    seed();
    renderToolbar();

    const select = toolButton('select');
    expect(select.getAttribute('aria-keyshortcuts')).toBe('v 1');
    expect(select.getAttribute('title')).toBe('Selection [v / 1]');

    const hand = toolButton('hand');
    expect(hand.getAttribute('aria-keyshortcuts')).toBe('h');
    expect(hand.getAttribute('title')).toBe('Hand [h]');
  });

  it('shows the declared numeric shortcut badge only where one exists', () => {
    seed();
    renderToolbar();

    const badges = (button: HTMLElement) => button.querySelectorAll('[class*="bottom-[2px]"]');
    expect(document.querySelectorAll('[class*="bottom-[2px]"]')).toHaveLength(10);

    expect(badges(toolButton('eraser'))).toHaveLength(1);
    expect(toolButton('eraser')).toHaveTextContent('0');
    expect(toolButton('image')).toHaveTextContent('9');
    expect(toolButton('select')).toHaveTextContent('1');

    expect(badges(toolButton('hand'))).toHaveLength(0);
    expect(toolButton('hand').getAttribute('aria-label')).toBe('Hand tool');
  });

  it('exposes a horizontal toolbar with an oriented separator', () => {
    seed();
    renderToolbar();

    const toolbar = screen.getByRole('toolbar', { name: 'Drawing tools' });
    expect(toolbar).toHaveAttribute('aria-orientation', 'horizontal');

    const separator = screen.getByRole('separator');
    expect(separator).toHaveAttribute('aria-orientation', 'vertical');
  });

  it('passes the live read-only flag to the extra-tools dropdown', () => {
    seed({ readOnly: false });
    renderToolbar();
    const live = screen.getByRole('button', { name: /frame and library tools/i });
    expect(live).toBeEnabled();
    expect(live).toHaveAttribute('aria-expanded', 'false');

    seed({ readOnly: true });
    renderToolbar();
    const gated = screen.getAllByRole('button', { name: /frame and library tools/i })[1]!;
    expect(gated).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Rectangle tool' })[1]).toBeDisabled();
    expect(screen.getAllByRole('button', { name: 'Hand tool' })[1]).toBeEnabled();
  });
});
