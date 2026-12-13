import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

vi.stubGlobal('ResizeObserver', MockResizeObserver);

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

describe('dropdown-menu unchecked indicators', () => {
  it('leaves the gutter empty when a checkbox item is unchecked', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem>Unchecked</DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    const item = screen.getByRole('menuitemcheckbox');
    expect(item).toHaveAttribute('aria-checked', 'false');
    expect(item.querySelector('span.absolute')).not.toBeNull();
    expect(item.querySelector('span.absolute')?.querySelector('svg')).toBeNull();
  });

  it('leaves the gutter empty when a radio item is unchecked', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuRadioGroup value="b">
            <DropdownMenuRadioItem value="a">Alpha</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="b">Bravo</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    const alpha = screen.getByRole('menuitemradio', { name: /alpha/i });
    const bravo = screen.getByRole('menuitemradio', { name: /bravo/i });

    expect(alpha).toHaveAttribute('aria-checked', 'false');
    expect(alpha.querySelector('span.absolute')?.querySelector('svg')).toBeNull();
    expect(bravo).toHaveAttribute('aria-checked', 'true');
    expect(bravo.querySelector('span.absolute')?.querySelector('svg')).not.toBeNull();
  });

  it('forwards the caller-controlled checked state verbatim', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked>On</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="a">
            <DropdownMenuRadioItem value="a">Alpha</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    expect(screen.getByRole('menuitemcheckbox')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: /alpha/i })).toHaveAttribute(
      'aria-checked',
      'true'
    );
  });
});

describe('dropdown-menu prop forwarding', () => {
  it('forwards event handlers and data attributes to the underlying primitive', async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onSelect} data-testid="item-a">
            Item A
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    const item = screen.getByRole('menuitem', { name: /item a/i });
    expect(item).toHaveAttribute('data-testid', 'item-a');

    await user.click(item);

    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('renders the submenu content with its base classes and the caller class last', async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent className="w-72" data-testid="subcontent">
                <DropdownMenuItem>Nested</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    await user.click(screen.getByRole('menuitem', { name: /more/i }));

    const submenu = screen.getByTestId('subcontent');
    expect(submenu.className).toContain('z-50');
    expect(submenu.className).toContain('bg-popover');
    expect(submenu.className.indexOf('w-72')).toBeGreaterThan(
      submenu.className.indexOf('bg-popover')
    );
    expect(screen.getByRole('menuitem', { name: /nested/i })).toBeInTheDocument();
  });
});

describe('dropdown-menu composition', () => {
  it('composes a labelled group inside a submenu without losing any part', () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Section</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent>
                <DropdownMenuItem>Nested</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuItem>Plain</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    expect(screen.getByRole('menuitem', { name: /more/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /plain/i })).toBeInTheDocument();
    expect(screen.getByText('Section')).toBeInTheDocument();

    expect(screen.queryByRole('menuitem', { name: /nested/i })).not.toBeInTheDocument();
  });
});
