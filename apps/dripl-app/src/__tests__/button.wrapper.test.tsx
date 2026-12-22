import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

afterEach(() => {
  cleanup();
});

type ButtonProps = React.ComponentProps<typeof Button>;
type Variant = NonNullable<ButtonProps['variant']>;
type Size = NonNullable<ButtonProps['size']>;

function tokens(classList: string): string[] {
  return [...new Set(classList.split(/\s+/).filter(Boolean))];
}

const VARIANT_MARKERS: Record<Variant, string[]> = {
  default: ['bg-action', 'text-primary-foreground', 'hover:bg-action-hover'],
  destructive: ['bg-destructive', 'text-destructive-foreground', 'hover:bg-destructive/90'],
  outline: ['border-input', 'bg-background', 'hover:bg-accent', 'hover:text-accent-foreground'],
  secondary: ['bg-secondary', 'text-secondary-foreground', 'hover:bg-secondary/80'],
  ghost: ['hover:bg-accent', 'hover:text-accent-foreground'],
  link: ['text-foreground', 'underline-offset-4', 'hover:underline'],
};

const VARIANT_NAMES = Object.keys(VARIANT_MARKERS) as Variant[];

const SIZE_MARKERS: Record<Size, string[]> = {
  default: ['h-9', 'px-4', 'py-2'],
  sm: ['h-8', 'px-3', 'text-xs'],
  lg: ['h-10', 'px-8'],
  icon: ['h-9', 'w-9'],
};

const SIZE_NAMES = Object.keys(SIZE_MARKERS) as Size[];

const BASE_CLASSES = [
  'inline-flex',
  'items-center',
  'justify-center',
  'gap-2',
  'whitespace-nowrap',
  'rounded-md',
  'text-sm',
  'font-medium',
  'transition-colors',
  'focus-visible:outline-none',
  'focus-visible:ring-1',
  'focus-visible:ring-ring',
  'disabled:pointer-events-none',
  'disabled:opacity-50',
  '[&_svg]:pointer-events-none',
  '[&_svg]:size-4',
  '[&_svg]:shrink-0',
];

function composed(props: ButtonProps) {
  return cn(
    buttonVariants({ variant: props.variant, size: props.size, className: props.className })
  );
}

describe('buttonVariants', () => {
  it('declares the base recipe when nothing is selected', () => {
    const out = tokens(buttonVariants());

    for (const cls of BASE_CLASSES) {
      expect(out).toContain(cls);
    }
    expect(out).toEqual(
      expect.arrayContaining([...VARIANT_MARKERS.default, ...SIZE_MARKERS.default])
    );
  });

  it('falls back to the default variant and size', () => {
    expect(buttonVariants()).toBe(buttonVariants({ variant: 'default', size: 'default' }));
  });

  it.each(VARIANT_NAMES)('selects %s and no other variant', variant => {
    const out = tokens(buttonVariants({ variant }));

    for (const marker of VARIANT_MARKERS[variant]) {
      expect(out).toContain(marker);
    }
    for (const other of VARIANT_NAMES) {
      if (other === variant) continue;
      for (const marker of VARIANT_MARKERS[other]) {
        if (VARIANT_MARKERS[variant].includes(marker)) continue;
        expect(out).not.toContain(marker);
      }
    }
    for (const cls of BASE_CLASSES) {
      expect(out).toContain(cls);
    }
  });

  it.each(SIZE_NAMES)('selects %s and no other size', size => {
    const out = tokens(buttonVariants({ size }));

    for (const marker of SIZE_MARKERS[size]) {
      expect(out).toContain(marker);
    }
    for (const other of SIZE_NAMES) {
      if (other === size) continue;
      for (const marker of SIZE_MARKERS[other]) {
        if (SIZE_MARKERS[size].includes(marker)) continue;
        expect(out).not.toContain(marker);
      }
    }
  });

  it('appends a caller class without resolving the conflict itself', () => {
    const out = tokens(buttonVariants({ className: 'h-12' }));

    expect(out).toContain('h-12');
    expect(out).toContain('h-9');
    expect(tokens(composed({ className: 'h-12' }))).toContain('h-12');
    expect(tokens(composed({ className: 'h-12' }))).not.toContain('h-9');
  });
});

describe('Button', () => {
  it('is named for React devtools', () => {
    expect(Button.displayName).toBe('Button');
  });

  it('renders a real button with the default recipe by default', () => {
    render(<Button data-testid="btn">Save</Button>);

    const button = screen.getByTestId('btn');
    expect(button.tagName).toBe('BUTTON');
    expect(tokens(button.className)).toEqual(tokens(composed({})));
    expect(button).toHaveTextContent('Save');
  });

  it('renders the child element instead of a button when asChild is set', () => {
    render(
      <Button asChild data-testid="link">
        <a href="/dashboard">Dashboard</a>
      </Button>
    );

    const link = screen.getByTestId('link');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', '/dashboard');
    expect(tokens(link.className)).toEqual(tokens(composed({})));
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('keeps the child element own classes when merging into it', () => {
    render(
      <Button asChild variant="ghost" size="sm" data-testid="link">
        <a className="uppercase" href="/pricing">
          Pricing
        </a>
      </Button>
    );

    const link = screen.getByTestId('link');
    expect(link).toHaveClass('uppercase');
    expect(tokens(link.className)).toEqual(
      expect.arrayContaining([...VARIANT_MARKERS.ghost, ...SIZE_MARKERS.sm])
    );
    expect(link.className.indexOf('uppercase')).toBeGreaterThan(
      link.className.indexOf('inline-flex')
    );
  });

  it('applies the selected variant and size to the rendered button', () => {
    render(
      <Button variant="destructive" size="lg" data-testid="btn">
        Delete
      </Button>
    );

    const out = tokens(screen.getByTestId('btn').className);
    for (const marker of [...VARIANT_MARKERS.destructive, ...SIZE_MARKERS.lg]) {
      expect(out).toContain(marker);
    }
    for (const marker of VARIANT_MARKERS.default) {
      expect(out).not.toContain(marker);
    }
  });

  it('forwards its ref and its props to the button element', () => {
    const nodes: HTMLButtonElement[] = [];
    const onClick = vi.fn<(event: React.MouseEvent<HTMLButtonElement>) => void>();

    render(
      <Button
        ref={node => {
          if (node) nodes.push(node);
        }}
        id="save-file"
        type="submit"
        form="file-form"
        onClick={onClick}
        data-testid="btn"
      >
        Save
      </Button>
    );

    const button = screen.getByTestId('btn');
    expect(button).toHaveAttribute('id', 'save-file');
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).toHaveAttribute('form', 'file-form');
    expect(nodes).toEqual([button]);

    button.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps the disabled state on the element and its disabled styling', () => {
    render(
      <Button disabled data-testid="btn">
        Save
      </Button>
    );

    const button = screen.getByTestId('btn');
    expect(button).toBeDisabled();
    expect(button).toHaveClass('disabled:pointer-events-none', 'disabled:opacity-50');
  });

  it('resolves a conflicting caller class in the caller favour', () => {
    render(
      <Button className="bg-red-500" data-testid="btn">
        Save
      </Button>
    );

    const out = tokens(screen.getByTestId('btn').className);
    expect(out).toContain('bg-red-500');
    expect(out).not.toContain('bg-action');
    expect(out).toContain('hover:bg-action-hover');
    for (const cls of BASE_CLASSES) {
      expect(out).toContain(cls);
    }
    for (const marker of SIZE_MARKERS.default) {
      expect(out).toContain(marker);
    }
  });
});
