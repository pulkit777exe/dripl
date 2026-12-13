import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area';

import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';

class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', StubResizeObserver);
});

const LAYOUT_PROPS = ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight'] as const;

const LAYOUT_DIMENSIONS: Record<string, number> = {
  offsetWidth: 100,
  offsetHeight: 100,
  clientWidth: 100,
  clientHeight: 100,
};

const CONTENT_PROPS = ['scrollWidth', 'scrollHeight'] as const;

function stubMeasuredOverflow() {
  for (const prop of [...LAYOUT_PROPS, ...CONTENT_PROPS]) {
    Object.defineProperty(HTMLElement.prototype, prop, {
      configurable: true,
      get: () => (prop in LAYOUT_DIMENSIONS ? LAYOUT_DIMENSIONS[prop]! : 300),
    });
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    }
  );
}

function unstubMeasuredOverflow() {
  for (const prop of [...LAYOUT_PROPS, ...CONTENT_PROPS]) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  unstubMeasuredOverflow();
});

type RootProps = React.ComponentProps<typeof ScrollArea>;
type BarProps = React.ComponentProps<typeof ScrollBar>;

function renderScrollArea(children: React.ReactNode = 'content', rootProps: RootProps = {}) {
  return render(
    <ScrollArea data-testid="root" type="always" {...rootProps}>
      {children}
    </ScrollArea>
  );
}

function bars(root: HTMLElement = screen.getByTestId('root')) {
  return [...root.querySelectorAll('[data-orientation]')] as HTMLElement[];
}

describe('ScrollArea', () => {
  it('declares its base positioning and clipping when no className is given', () => {
    renderScrollArea();

    expect(screen.getByTestId('root')).toHaveClass('relative', 'overflow-hidden');
  });

  it('resolves conflicting clipping and sizing classes in the caller favour', () => {
    renderScrollArea('content', { className: 'overflow-auto h-64' });

    const root = screen.getByTestId('root');
    expect(root).toHaveClass('overflow-auto', 'h-64');
    expect(root.className).not.toContain('overflow-hidden');
    expect(root).toHaveClass('relative');
  });

  it('wraps the children in a viewport that fills the root and inherits its rounding', () => {
    renderScrollArea(<p data-testid="child">content</p>);

    const root = screen.getByTestId('root');
    const viewport = root.querySelector('[data-radix-scroll-area-viewport]');
    expect(viewport).not.toBeNull();
    expect(viewport).toHaveClass('h-full', 'w-full', 'rounded-[inherit]');
    expect(viewport).toContainElement(screen.getByTestId('child'));
  });

  it('mounts a vertical scroll bar alongside the viewport', () => {
    renderScrollArea();

    const rendered = bars();
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toHaveAttribute('data-orientation', 'vertical');
  });

  it('renders the corner element Radix uses to inset the overlapping bars', () => {
    renderScrollArea();

    const root = screen.getByTestId('root');
    expect(root.style.getPropertyValue('--radix-scroll-area-corner-width')).not.toBe('');
    expect(root.style.getPropertyValue('--radix-scroll-area-corner-height')).not.toBe('');
  });

  it('forwards its ref and extra props to the root element', () => {
    const nodes: HTMLElement[] = [];

    renderScrollArea('content', {
      id: 'files-scroll',
      ref: node => {
        if (node) nodes.push(node);
      },
    });

    const root = screen.getByTestId('root');
    expect(root).toHaveAttribute('id', 'files-scroll');
    expect(nodes).toEqual([root]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(ScrollArea.displayName).toBe(
      (ScrollAreaPrimitive.Root as { displayName?: string }).displayName
    );
  });
});

describe('ScrollBar', () => {
  function renderBar(barProps: BarProps = {}) {
    renderScrollArea(
      <>
        content
        <ScrollBar data-testid="bar" {...barProps} />
      </>
    );
    return screen.getByTestId('bar');
  }

  it('defaults to the vertical orientation and its vertical layout', () => {
    const bar = renderBar();

    expect(bar).toHaveAttribute('data-orientation', 'vertical');
    expect(bar).toHaveClass('h-full', 'w-2.5', 'border-l', 'border-l-transparent', 'p-[1px]');
    expect(bar.className).not.toContain('flex-col');
    expect(bar.className).not.toContain('border-t-transparent');
    expect(bar.className).not.toContain('h-2.5');
  });

  it('lays a horizontal bar out on the other axis', () => {
    const bar = renderBar({ orientation: 'horizontal' });

    expect(bar).toHaveAttribute('data-orientation', 'horizontal');
    expect(bar).toHaveClass('h-2.5', 'flex-col', 'border-t', 'border-t-transparent', 'p-[1px]');
    expect(bar.className).not.toContain('h-full');
    expect(bar.className).not.toContain('w-2.5');
    expect(bar.className).not.toContain('border-l-transparent');
  });

  it('declares the shared base on a bar of either orientation', () => {
    const shared = ['flex', 'touch-none', 'select-none', 'transition-colors'];

    for (const orientation of ['vertical', 'horizontal'] as const) {
      const bar = renderBar({ orientation });
      for (const cls of shared) {
        expect(bar).toHaveClass(cls);
      }
      cleanup();
    }
  });

  it('resolves conflicting sizing classes in the caller favour', () => {
    const bar = renderBar({ className: 'w-4' });

    expect(bar).toHaveClass('w-4');
    expect(bar.className).not.toContain('w-2.5');
    expect(bar).toHaveClass('h-full');
  });

  it('nests the draggable thumb inside the bar for either orientation', async () => {
    for (const orientation of ['vertical', 'horizontal'] as const) {
      stubMeasuredOverflow();
      const bar = renderBar({ orientation });

      await waitFor(() => expect(bar.firstElementChild).not.toBeNull());
      expect(bar.firstElementChild).toHaveClass('relative', 'flex-1', 'rounded-full', 'bg-border');
      cleanup();
    }
  });

  it('forwards its ref and extra props to the bar element', () => {
    const nodes: HTMLElement[] = [];

    renderBar({
      id: 'h-bar',
      ref: node => {
        if (node) nodes.push(node);
      },
    });

    const bar = screen.getByTestId('bar');
    expect(bar).toHaveAttribute('id', 'h-bar');
    expect(nodes).toEqual([bar]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(ScrollBar.displayName).toBe(
      (ScrollAreaPrimitive.ScrollAreaScrollbar as { displayName?: string }).displayName
    );
  });
});
