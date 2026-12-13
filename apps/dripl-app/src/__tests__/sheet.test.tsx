import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetOverlay,
  SheetPortal,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';

function renderSheet(content: React.ReactNode) {
  return render(
    <Sheet open>
      <SheetTrigger>trigger</SheetTrigger>
      {content}
    </Sheet>
  );
}

afterEach(() => {
  cleanup();
});

describe('sheet overlay', () => {
  it('resolves a conflicting colour class in the caller favour', () => {
    renderSheet(
      <SheetPortal>
        <SheetOverlay className="bg-red-500" data-testid="overlay" />
      </SheetPortal>
    );

    const overlay = screen.getByTestId('overlay');
    expect(overlay.className).toContain('fixed inset-0 z-50');
    expect(overlay.className).toContain('bg-red-500');
    expect(overlay.className).not.toContain('bg-black/80');
    expect(overlay.className.indexOf('bg-red-500')).toBeGreaterThan(
      overlay.className.indexOf('fixed inset-0')
    );
    expect(overlay).toHaveAttribute('data-testid', 'overlay');
  });

  it('forwards its ref to the rendered overlay element', () => {
    const nodes: HTMLElement[] = [];

    renderSheet(
      <SheetPortal>
        <SheetOverlay
          ref={node => {
            if (node) nodes.push(node);
          }}
          data-testid="overlay"
        />
      </SheetPortal>
    );

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toBe(screen.getByTestId('overlay'));
  });

  it('declares open-state animation classes and receives the open data-state', () => {
    renderSheet(
      <SheetPortal>
        <SheetOverlay data-testid="overlay" />
      </SheetPortal>
    );

    const overlay = screen.getByTestId('overlay');
    expect(overlay).toHaveAttribute('data-state', 'open');
    expect(overlay.className).toContain('data-[state=open]:fade-in-0');
    expect(overlay.className).toContain('data-[state=closed]:fade-out-0');
    expect(overlay.className).toContain('data-[state=open]:animate-in');
    expect(overlay).toHaveClass('bg-black/80');
  });
});

describe('sheet content side variants', () => {
  const SIDES = [
    { side: 'top', present: ['inset-x-0', 'top-0', 'border-b'], absent: ['inset-y-0', 'bottom-0'] },
    {
      side: 'bottom',
      present: ['inset-x-0', 'bottom-0', 'border-t'],
      absent: ['inset-y-0', 'top-0'],
    },
    {
      side: 'left',
      present: ['inset-y-0', 'left-0', 'border-r', 'sm:max-w-sm'],
      absent: ['inset-y-0 right-0'],
    },
    {
      side: 'right',
      present: ['inset-y-0', 'right-0', 'border-l', 'sm:max-w-sm'],
      absent: ['inset-y-0 left-0'],
    },
  ] as const;

  it.each(SIDES)(
    'applies the $side edge tokens and not the others',
    ({ side, present, absent }) => {
      renderSheet(
        <SheetContent side={side} data-testid="content">
          body
        </SheetContent>
      );

      const content = screen.getByTestId('content');
      for (const cls of present) {
        expect(content).toHaveClass(cls);
      }
      for (const cls of absent) {
        expect(content.className).not.toContain(cls);
      }
      expect(content).toHaveClass('fixed', 'z-50', 'gap-4', 'bg-background', 'p-6', 'shadow-lg');
    }
  );

  it('defaults to the right side when no side is given', () => {
    renderSheet(<SheetContent data-testid="content">body</SheetContent>);

    const content = screen.getByTestId('content');
    expect(content).toHaveClass('inset-y-0', 'right-0', 'border-l');
    expect(content.className).toContain('data-[state=open]:slide-in-from-right');
    expect(content.className).not.toContain('inset-x-0');
  });

  it('renders identically to an explicit right side', () => {
    renderSheet(<SheetContent data-testid="implicit">a</SheetContent>);
    const implicit = screen.getByTestId('implicit').className;
    cleanup();

    renderSheet(
      <SheetContent side="right" data-testid="explicit">
        a
      </SheetContent>
    );
    const explicit = screen.getByTestId('explicit').className;

    expect(implicit).toBe(explicit);
  });

  it.each([
    ['top', 'data-[state=open]:slide-in-from-top', 'data-[state=closed]:slide-out-to-top'],
    ['bottom', 'data-[state=open]:slide-in-from-bottom', 'data-[state=closed]:slide-out-to-bottom'],
    ['left', 'data-[state=open]:slide-in-from-left', 'data-[state=closed]:slide-out-to-left'],
    ['right', 'data-[state=open]:slide-in-from-right', 'data-[state=closed]:slide-out-to-right'],
  ])('pairs the %s edge with its own slide direction', (side, enter, exit) => {
    renderSheet(
      <SheetContent side={side as 'top' | 'bottom' | 'left' | 'right'} data-testid="content">
        body
      </SheetContent>
    );

    const content = screen.getByTestId('content');
    expect(content.className).toContain(enter);
    expect(content.className).toContain(exit);
  });
});

describe('sheet content', () => {
  it('resolves conflicting padding and background classes in the caller favour', () => {
    renderSheet(
      <SheetContent className="bg-red-500 p-2" data-testid="content">
        body
      </SheetContent>
    );

    const content = screen.getByTestId('content');
    expect(content).toHaveClass('bg-red-500', 'p-2');
    expect(content.className).not.toContain('bg-background');
    expect(content.className).not.toContain('p-6');
    expect(content).toHaveClass('shadow-lg', 'transition', 'ease-in-out');
  });

  it('portals an overlay and the caller children into the sheet panel', () => {
    const { container } = renderSheet(
      <SheetContent data-testid="content">
        <SheetHeader>
          <SheetTitle>Title</SheetTitle>
          <SheetDescription>Description</SheetDescription>
        </SheetHeader>
        <p>panel body</p>
      </SheetContent>
    );

    const content = screen.getByTestId('content');
    expect(content).toHaveTextContent('panel body');
    expect(screen.getByText('Title')).toBeInTheDocument();
    const overlay = document.querySelector('div.fixed.inset-0.z-50');
    expect(overlay).not.toBeNull();
    expect(content.contains(overlay)).toBe(false);
    expect(container).not.toContainElement(content);
    expect(document.body).toContainElement(content);
  });

  it('renders the built-in close button with its icon and screen-reader label', () => {
    renderSheet(<SheetContent data-testid="content">body</SheetContent>);

    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toBe(screen.getByTestId('content').querySelector('button'));
    expect(close.tagName).toBe('BUTTON');
    expect(close.className).toBe(
      'absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background ' +
        'transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 ' +
        'focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none ' +
        'data-[state=open]:bg-secondary'
    );
    const icon = close.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveClass('h-4', 'w-4');
    expect(screen.getByText('Close')).toHaveClass('sr-only');
  });

  it('declares its open-state animation and slide classes alongside data-state', () => {
    renderSheet(<SheetContent data-testid="content">body</SheetContent>);

    const content = screen.getByTestId('content');
    expect(content).toHaveAttribute('data-state', 'open');
    expect(content.className).toContain('data-[state=open]:animate-in');
    expect(content.className).toContain('data-[state=open]:duration-500');
    expect(content.className).toContain('data-[state=closed]:duration-300');
  });

  it('forwards extra props and its ref to the panel element', () => {
    const nodes: HTMLElement[] = [];

    renderSheet(
      <SheetContent
        id="settings-sheet"
        data-testid="content"
        ref={node => {
          if (node) nodes.push(node);
        }}
      >
        body
      </SheetContent>
    );

    const content = screen.getByTestId('content');
    expect(content).toHaveAttribute('id', 'settings-sheet');
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toBe(content);
    expect(content).not.toHaveAttribute('side');
  });
});

describe('sheet header and footer', () => {
  it('renders the header as a div with its stacked layout and a merged override', () => {
    render(
      <SheetHeader className="space-y-4" data-testid="header">
        Heading
      </SheetHeader>
    );

    const header = screen.getByTestId('header');
    expect(header.tagName).toBe('DIV');
    expect(header).toHaveClass('flex', 'flex-col', 'text-center', 'sm:text-left', 'space-y-4');
    expect(header.className).not.toContain('space-y-2');
    expect(header).toHaveTextContent('Heading');
  });

  it('declares the header base gap when no className is given', () => {
    render(<SheetHeader data-testid="header">Heading</SheetHeader>);

    expect(screen.getByTestId('header')).toHaveClass('space-y-2');
  });

  it('renders the footer with the reversed column layout and a merged override', () => {
    render(
      <SheetFooter className="sm:space-x-4" data-testid="footer">
        actions
      </SheetFooter>
    );

    const footer = screen.getByTestId('footer');
    expect(footer.tagName).toBe('DIV');
    expect(footer).toHaveClass(
      'flex',
      'flex-col-reverse',
      'sm:flex-row',
      'sm:justify-end',
      'sm:space-x-4'
    );
    expect(footer.className).not.toContain('sm:space-x-2');
    expect(footer).toHaveTextContent('actions');
  });

  it('declares the footer base action gap when no className is given', () => {
    render(<SheetFooter data-testid="footer">actions</SheetFooter>);

    expect(screen.getByTestId('footer')).toHaveClass('sm:space-x-2');
  });

  it('spreads arbitrary props onto the header and footer elements', () => {
    const onHeaderClick = vi.fn();
    const onFooterClick = vi.fn();

    render(
      <>
        <SheetHeader data-testid="header" onClick={onHeaderClick} />
        <SheetFooter data-testid="footer" onClick={onFooterClick} />
      </>
    );

    const header = screen.getByTestId('header');
    const footer = screen.getByTestId('footer');
    header.click();
    footer.click();

    expect(onHeaderClick).toHaveBeenCalledTimes(1);
    expect(onFooterClick).toHaveBeenCalledTimes(1);
  });
});

describe('sheet title and description', () => {
  it('renders the title as the accessible heading with its type scale', () => {
    renderSheet(
      <SheetContent data-testid="content">
        <SheetTitle>Share this sheet</SheetTitle>
        <SheetDescription>Anyone with the link can edit.</SheetDescription>
      </SheetContent>
    );

    const content = screen.getByTestId('content');
    const title = screen.getByRole('heading', { name: 'Share this sheet' });
    expect(title.tagName).toBe('H2');
    expect(title).toHaveClass('text-lg', 'font-semibold', 'text-foreground');
    expect(content).toHaveAttribute('aria-labelledby', title.id);

    const description = screen.getByText('Anyone with the link can edit.');
    expect(description.tagName).toBe('P');
    expect(description).toHaveClass('text-sm', 'text-muted-foreground');
    expect(content).toHaveAttribute('aria-describedby', description.id);
  });

  it('resolves conflicting text size and colour classes in the caller favour', () => {
    renderSheet(
      <SheetContent data-testid="content">
        <SheetTitle className="text-sm text-red-500">Share</SheetTitle>
        <SheetDescription className="text-base">Desc</SheetDescription>
      </SheetContent>
    );

    const title = screen.getByRole('heading', { name: 'Share' });
    expect(title).toHaveClass('text-sm', 'text-red-500');
    expect(title.className).not.toContain('text-lg');
    expect(title.className).not.toContain('text-foreground');

    const description = screen.getByText('Desc');
    expect(description).toHaveClass('text-base');
    expect(description.className).not.toContain('text-sm');
    expect(description).toHaveClass('text-muted-foreground');
  });

  it('forwards refs and extra props on the title and description', () => {
    const titleNodes: HTMLElement[] = [];
    const descriptionNodes: HTMLElement[] = [];

    renderSheet(
      <SheetContent data-testid="content">
        <SheetTitle
          data-testid="title"
          ref={node => {
            if (node) titleNodes.push(node);
          }}
        >
          Share
        </SheetTitle>
        <SheetDescription
          data-testid="description"
          ref={node => {
            if (node) descriptionNodes.push(node);
          }}
        >
          Desc
        </SheetDescription>
      </SheetContent>
    );

    expect(titleNodes).toEqual([screen.getByTestId('title')]);
    expect(descriptionNodes).toEqual([screen.getByTestId('description')]);
  });
});
