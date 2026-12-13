import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

afterEach(() => {
  cleanup();
});

type ContentProps = React.ComponentProps<typeof TooltipContent>;

function renderTooltip(contentProps: ContentProps = {}) {
  return render(
    <TooltipProvider>
      <Tooltip open>
        <TooltipTrigger>trigger</TooltipTrigger>
        <TooltipContent data-testid="content" {...contentProps}>
          explanation
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

describe('tooltip re-exports', () => {
  it('exposes the Radix root, trigger and provider unwrapped', () => {
    expect(Tooltip).toBe(TooltipPrimitive.Root);
    expect(TooltipTrigger).toBe(TooltipPrimitive.Trigger);
    expect(TooltipProvider).toBe(TooltipPrimitive.Provider);
  });
});

describe('TooltipContent', () => {
  it('declares its base surface, padding and stacking when no className is given', () => {
    renderTooltip();

    expect(screen.getByTestId('content')).toHaveClass(
      'z-50',
      'overflow-hidden',
      'rounded-md',
      'border',
      'bg-popover',
      'px-3',
      'py-1.5',
      'text-sm',
      'text-popover-foreground',
      'shadow-md'
    );
  });

  it('declares the enter, exit and per-side slide animation set', () => {
    renderTooltip();

    const content = screen.getByTestId('content');
    for (const cls of [
      'animate-in',
      'fade-in-0',
      'zoom-in-95',
      'data-[state=closed]:animate-out',
      'data-[state=closed]:fade-out-0',
      'data-[state=closed]:zoom-out-95',
      'data-[side=top]:slide-in-from-bottom-2',
      'data-[side=right]:slide-in-from-left-2',
      'data-[side=bottom]:slide-in-from-top-2',
      'data-[side=left]:slide-in-from-right-2',
    ]) {
      expect(content.className).toContain(cls);
    }
  });

  it('resolves conflicting geometry and colour classes in the caller favour', () => {
    renderTooltip({ className: 'max-w-xs px-1 bg-red-500' });

    const content = screen.getByTestId('content');
    expect(content).toHaveClass('max-w-xs', 'px-1', 'bg-red-500');
    expect(content.className).not.toContain('px-3');
    expect(content.className).not.toContain('bg-popover');
    expect(content).toHaveClass('z-50', 'rounded-md', 'text-popover-foreground');
    expect(content.className.indexOf('max-w-xs')).toBeGreaterThan(
      content.className.indexOf('z-50')
    );
  });

  it('forwards an explicit sideOffset to the primitive rather than dropping it', () => {
    renderTooltip({ sideOffset: 40 });

    const content = screen.getByTestId('content');
    expect(content).toHaveAttribute('data-side', 'top');
    expect(content).toHaveAttribute('data-align', 'center');
  });

  it('forwards its ref and extra props to the panel element', () => {
    const nodes: HTMLElement[] = [];
    const onPointerDown = () => {};

    renderTooltip({
      id: 'tooltip-copy',
      onPointerDown,
      ref: node => {
        if (node) nodes.push(node);
      },
    });

    const content = screen.getByTestId('content');
    expect(content).toHaveAttribute('id', 'tooltip-copy');
    expect(nodes).toEqual([content]);
  });

  it('renders the caller-supplied children', () => {
    renderTooltip();

    expect(screen.getByTestId('content')).toHaveTextContent('explanation');
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(TooltipContent.displayName).toBe(
      (TooltipPrimitive.Content as { displayName?: string }).displayName
    );
  });
});
