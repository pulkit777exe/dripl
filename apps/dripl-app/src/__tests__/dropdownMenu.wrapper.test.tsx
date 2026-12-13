import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

class MockResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function renderMenu(children: React.ReactNode) {
  return render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>open</DropdownMenuTrigger>
      <DropdownMenuContent>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', MockResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('dropdown-menu wrapper classes', () => {
  it('merges caller classes after the base classes on items', () => {
    renderMenu(<DropdownMenuItem className="text-red-500">Item</DropdownMenuItem>);

    const item = screen.getByRole('menuitem');
    expect(item.className).toContain('relative flex cursor-default');
    expect(item.className.indexOf('text-red-500')).toBeGreaterThan(
      item.className.indexOf('focus:text-accent-foreground')
    );
  });

  it('renders the shortcut span with its alignment classes and merges overrides', () => {
    renderMenu(
      <DropdownMenuItem>
        Open
        <DropdownMenuShortcut className="text-red-500">⌘O</DropdownMenuShortcut>
      </DropdownMenuItem>
    );

    const shortcut = screen.getByText('⌘O');
    expect(shortcut.tagName).toBe('SPAN');
    expect(shortcut.className).toBe('ml-auto text-xs tracking-widest opacity-60 text-red-500');
  });

  it('applies the inset padding only when inset is set', () => {
    const { rerender } = renderMenu(
      <>
        <DropdownMenuLabel inset>Section</DropdownMenuLabel>
        <DropdownMenuItem inset>Inset item</DropdownMenuItem>
        <DropdownMenuItem>Flush item</DropdownMenuItem>
      </>
    );

    expect(screen.getByText('Section')).toHaveClass('px-2', 'py-1.5', 'font-semibold', 'pl-8');
    expect(screen.getByText('Inset item')).toHaveClass('pl-8');
    expect(screen.getByText('Flush item')).not.toHaveClass('pl-8');

    rerender(
      <DropdownMenu defaultOpen>
        <DropdownMenuContent>
          <DropdownMenuLabel>Section</DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    );

    expect(screen.getByText('Section')).not.toHaveClass('pl-8');
  });

  it('renders the separator with its rule styling', () => {
    renderMenu(<DropdownMenuSeparator data-testid="rule" />);

    expect(screen.getByTestId('rule')).toHaveClass('-mx-1', 'my-1', 'h-px', 'bg-muted');
  });
});

describe('dropdown-menu item indicators', () => {
  it('places the check indicator in a reserved left gutter when checked', () => {
    renderMenu(<DropdownMenuCheckboxItem checked>Checked</DropdownMenuCheckboxItem>);

    const item = screen.getByRole('menuitemcheckbox');
    expect(item).toHaveAttribute('aria-checked', 'true');
    const gutter = item.querySelector('span.absolute');
    expect(gutter).not.toBeNull();
    expect(gutter).toHaveClass('left-2');
    const glyph = gutter!.querySelector('svg');
    expect(glyph).toHaveAttribute('class', expect.stringContaining('lucide-check'));
    expect(glyph).toHaveClass('h-4', 'w-4');
  });

  it('places a filled circle in the gutter for the selected radio item', () => {
    renderMenu(
      <DropdownMenuRadioGroup value="b">
        <DropdownMenuRadioItem value="a">Alpha</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="b">Bravo</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    );

    const item = screen.getByRole('menuitemradio', { name: /bravo/i });
    expect(item).toHaveAttribute('aria-checked', 'true');
    const gutter = item.querySelector('span.absolute');
    expect(gutter).not.toBeNull();
    const icon = gutter!.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon!.getAttribute('class')).toContain('lucide-circle');
    expect(icon!.getAttribute('class')).toContain('fill-current');
    expect(icon).toHaveClass('h-2', 'w-2');
  });
});

describe('dropdown-menu submenu trigger', () => {
  it('renders the submenu label followed by a chevron affordance', () => {
    renderMenu(
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
      </DropdownMenuSub>
    );

    const trigger = screen.getByRole('menuitem', { name: /more/i });
    expect(trigger).toHaveTextContent('More');
    const chevron = trigger.querySelector('svg');
    expect(chevron).not.toBeNull();
    expect(chevron!.getAttribute('class')).toContain('ml-auto');
  });
});

describe('dropdown-menu content', () => {
  it('portals the menu content to document.body rather than the render container', () => {
    const { container } = renderMenu(<DropdownMenuItem>Item</DropdownMenuItem>);

    expect(container).not.toContainElement(screen.getByRole('menu'));
    expect(document.body).toContainElement(screen.getByRole('menu'));
  });
});
