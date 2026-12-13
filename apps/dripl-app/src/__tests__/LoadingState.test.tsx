import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CardSkeleton,
  FormSkeleton,
  LoadingState,
  PageSkeleton,
  Skeleton,
} from '@/components/ui/LoadingState';

afterEach(() => {
  cleanup();
});

function skeletons(container: HTMLElement = document.body) {
  return [...container.querySelectorAll('.animate-pulse')] as HTMLElement[];
}

describe('Skeleton', () => {
  it('declares its base pulse animation and paper fill when no className is given', () => {
    render(<Skeleton data-testid="sk" />);

    expect(screen.getByTestId('sk')).toHaveClass('animate-pulse', 'rounded-md', 'bg-[#E8E5DE]');
  });

  it('resolves conflicting sizing and shape classes in the caller favour', () => {
    render(<Skeleton data-testid="sk" className="h-5 w-32 rounded-full" />);

    const sk = screen.getByTestId('sk');
    expect(sk).toHaveClass('h-5', 'w-32', 'rounded-full');
    expect(sk.className).not.toContain('rounded-md');
    expect(sk).toHaveClass('animate-pulse', 'bg-[#E8E5DE]');
  });

  it('hides itself from assistive technology', () => {
    render(<Skeleton data-testid="sk" />);

    expect(screen.getByTestId('sk')).toHaveAttribute('aria-hidden', 'true');
  });

  it('spreads arbitrary props onto the div and renders a plain div', () => {
    render(<Skeleton data-testid="sk" id="header-skeleton" title="placeholder" />);

    const sk = screen.getByTestId('sk');
    expect(sk.tagName).toBe('DIV');
    expect(sk).toHaveAttribute('id', 'header-skeleton');
    expect(sk).toHaveAttribute('title', 'placeholder');
  });
});

describe('LoadingState', () => {
  it('announces itself politely as a busy status region', () => {
    render(<LoadingState />);

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-busy', 'true');
  });

  it('falls back to a default message when none is given', () => {
    render(<LoadingState />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading...');
  });

  it('renders the caller message in place of the default', () => {
    render(<LoadingState message="Loading canvas..." />);

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Loading canvas...');
    expect(status.textContent).not.toContain('Loading...');
  });

  it('resolves conflicting layout classes in the caller favour', () => {
    render(<LoadingState className="py-2" />);

    const status = screen.getByRole('status');
    expect(status).toHaveClass('py-2');
    expect(status.className).not.toContain('py-20');
    expect(status).toHaveClass('flex', 'flex-col', 'items-center', 'justify-center');
  });

  it('draws a two-ring spinner that stays out of the accessibility tree', () => {
    const { container } = render(<LoadingState />);

    const spinner = container.querySelector('[aria-hidden="true"]');
    expect(spinner).not.toBeNull();
    const rings = [...(spinner as HTMLElement).children] as HTMLElement[];
    expect(rings).toHaveLength(2);
    expect(rings[0]).toHaveClass(
      'absolute',
      'inset-0',
      'border-2',
      'border-[#E8462A]/20',
      'rounded-full'
    );
    expect(rings[1]).toHaveClass('animate-spin', 'border-t-transparent');
  });

  it('sets the message type scale and muted colour', () => {
    const { container } = render(<LoadingState message="Loading" />);

    const message = container.querySelector('p');
    expect(message).toHaveClass('text-[13px]', 'text-[#6B6860]');
  });
});

describe('PageSkeleton', () => {
  const EXPECTED_CARDS = 12;

  it('fills the viewport with a page-shaped skeleton', () => {
    const { container } = render(<PageSkeleton />);

    const page = container.firstElementChild as HTMLElement;
    expect(page).toHaveClass('flex', 'h-dvh', 'w-full', 'bg-[#F0EDE6]');
  });

  it('renders the twelve placeholder cards the grid is sized for', () => {
    const { container } = render(<PageSkeleton />);

    const grid = container.querySelector('.grid') as HTMLElement;
    expect(grid).not.toBeNull();
    const cards = [...grid.children] as HTMLElement[];
    expect(cards).toHaveLength(EXPECTED_CARDS);
    for (const card of cards) {
      expect(card).toHaveClass(
        'rounded-lg',
        'border',
        'border-[#E4E0D9]',
        'bg-[#FAFAF7]',
        'overflow-hidden'
      );
      expect(skeletons(card)).toHaveLength(3);
    }
  });

  it('renders a header band above the content area', () => {
    const { container } = render(<PageSkeleton />);

    const header = container.querySelector('.border-b') as HTMLElement;
    expect(header).toHaveClass(
      'flex',
      'items-center',
      'justify-between',
      'border-b',
      'border-[#E4E0D9]',
      'bg-[#FAFAF7]'
    );
    const headerSkeletons = skeletons(header);
    expect(headerSkeletons).toHaveLength(2);
    expect(new Set(headerSkeletons.map(s => s.className)).size).toBe(2);
  });
});

describe('CardSkeleton', () => {
  it('matches the card shape the page grid uses', () => {
    const page = render(<PageSkeleton />);
    const gridCard = page.container.querySelector('.grid > div') as HTMLElement;

    const card = render(<CardSkeleton />);
    const cardRoot = card.container.firstElementChild as HTMLElement;

    expect(cardRoot.className).toBe(gridCard.className);
    expect(skeletons(card.container).map(s => s.className)).toEqual(
      skeletons(gridCard).map(s => s.className)
    );
  });

  it('renders a media placeholder above two text placeholders', () => {
    const { container } = render(<CardSkeleton />);

    const found = skeletons(container);
    expect(found).toHaveLength(3);
    expect(found[0]).toHaveClass('aspect-square', 'w-full');
    expect(found[1]).toHaveClass('h-4', 'w-3/4');
    expect(found[2]).toHaveClass('h-3', 'w-1/2');
  });
});

describe('FormSkeleton', () => {
  it('renders two labelled fields above a full-width submit placeholder', () => {
    const { container } = render(<FormSkeleton />);

    const found = skeletons(container);
    expect(found).toHaveLength(5);
    const widths = found.map(s => {
      const match = s.className.match(/\bw-(\S+)/);
      if (!match) throw new Error(`skeleton with no width class: ${s.className}`);
      return match[1]!;
    });
    const full = widths.filter(w => w === 'full');
    const labels = widths.filter(w => w !== 'full');
    expect(full).toHaveLength(3);
    expect(labels).toHaveLength(2);
    expect(new Set(labels).size).toBe(2);
  });

  it('sets the outer and inner spacing that groups the fields', () => {
    const { container } = render(<FormSkeleton />);

    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveClass('space-y-4');
    const groups = [...root.children] as HTMLElement[];
    expect(groups).toHaveLength(3);
    for (const group of groups.slice(0, 2)) {
      expect(group).toHaveClass('space-y-2');
    }
  });
});
