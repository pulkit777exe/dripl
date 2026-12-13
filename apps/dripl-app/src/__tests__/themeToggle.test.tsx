import { act, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeToggle } from '@/components/ThemeToggle';

const { themeState } = vi.hoisted(() => ({
  themeState: {
    resolvedTheme: 'light' as 'light' | 'dark' | undefined,
    setTheme: vi.fn<(theme: string) => void>(),
  },
}));

vi.mock('next-themes', () => ({ useTheme: () => themeState }));

function toggleButton(): HTMLElement {
  return screen.getByRole('button');
}

describe('ThemeToggle', () => {
  beforeEach(() => {
    themeState.resolvedTheme = 'light';
    themeState.setTheme.mockClear();
  });

  it('renders a sized placeholder, not a button, before it has mounted', () => {
    const html = renderToStaticMarkup(<ThemeToggle />);

    expect(html).toContain('w-9');
    expect(html).not.toContain('<button');
  });

  it('replaces the placeholder with a labelled button once mounted', async () => {
    await act(async () => {
      render(<ThemeToggle />);
    });

    expect(toggleButton()).toBeInTheDocument();
    expect(toggleButton()).toHaveAttribute('title', 'Switch to dark mode');
  });

  it('requests dark when the resolved theme is light', async () => {
    await act(async () => {
      render(<ThemeToggle />);
    });

    await act(async () => {
      toggleButton().click();
    });
    expect(themeState.setTheme).toHaveBeenCalledExactlyOnceWith('dark');
  });

  it('requests light when the resolved theme is dark, and says so', async () => {
    themeState.resolvedTheme = 'dark';
    await act(async () => {
      render(<ThemeToggle />);
    });

    expect(toggleButton()).toHaveAttribute('title', 'Switch to light mode');
    await act(async () => {
      toggleButton().click();
    });
    expect(themeState.setTheme).toHaveBeenCalledExactlyOnceWith('light');
  });

  it('flips the icon swap state to match the resolved theme', async () => {
    themeState.resolvedTheme = 'dark';
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ rerender } = render(<ThemeToggle />));
    });

    const swap = () => document.querySelector('.t-icon-swap')!;
    expect(swap().getAttribute('data-state')).toBe('b');

    themeState.resolvedTheme = 'light';
    await act(async () => {
      rerender(<ThemeToggle />);
    });
    expect(swap().getAttribute('data-state')).toBe('a');
  });

  it('treats an unresolved theme as light', async () => {
    themeState.resolvedTheme = undefined;
    await act(async () => {
      render(<ThemeToggle />);
    });

    expect(toggleButton()).toHaveAttribute('title', 'Switch to dark mode');
    await act(async () => {
      toggleButton().click();
    });
    expect(themeState.setTheme).toHaveBeenCalledExactlyOnceWith('dark');
  });
});
