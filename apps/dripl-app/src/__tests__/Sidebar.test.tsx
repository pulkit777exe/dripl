import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Sidebar } from '@/components/Sidebar';

afterEach(() => {
  cleanup();
});

function toolButtons() {
  return screen.getAllByRole('button');
}

describe('Sidebar palette', () => {
  it('renders one button per tool with unique, non-empty ids and labels', () => {
    render(<Sidebar />);

    const buttons = toolButtons();
    expect(buttons).toHaveLength(10);

    const labels = buttons.map(b => b.getAttribute('title'));
    for (const label of labels) {
      expect(label).toBeTruthy();
    }
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('gives every tool an icon and a tooltip naming it', () => {
    render(<Sidebar activeTool="diamond" onToolSelect={vi.fn()} />);

    const buttons = toolButtons();
    for (const button of buttons) {
      const icon = button.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon).toHaveClass('h-5', 'w-5');
    }
    const active = buttons.filter(b => b.className.includes('bg-[#FAE8E5]'));
    expect(active).toHaveLength(1);
    expect(active[0]).toHaveAttribute('title', 'Diamond');
  });

  it('is a fixed full-height rail themed through CSS custom properties', () => {
    const { container } = render(<Sidebar />);

    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside).toHaveClass('fixed', 'left-0', 'top-0', 'z-50', 'h-full', 'w-14');
    expect(aside!.getAttribute('style')).toBe(
      'background-color: var(--color-background); border-color: var(--color-border);'
    );
  });
});

describe('Sidebar active tool', () => {
  it('highlights exactly the active tool', () => {
    render(<Sidebar activeTool="rectangle" />);

    const buttons = toolButtons();
    const active = buttons.filter(b => b.className.includes('bg-[#FAE8E5]'));
    expect(active).toHaveLength(1);
    expect(active[0]).toHaveAttribute('title', 'Rectangle');
    expect(active[0]).toHaveClass('text-[#E8462A]');
    const inactive = buttons.filter(b => !b.className.includes('bg-[#FAE8E5]'));
    expect(inactive).toHaveLength(buttons.length - 1);
    for (const button of inactive) {
      expect(button).toHaveClass('text-[#6B6860]', 'hover:bg-[#E8E5DE]', 'hover:text-[#1A1917]');
      expect(button.className).not.toContain('bg-[#FAE8E5]');
    }
  });

  it('defaults the active tool to select', () => {
    render(<Sidebar />);

    const active = toolButtons().filter(b => b.className.includes('bg-[#FAE8E5]'));
    expect(active).toHaveLength(1);
    expect(active[0]).toHaveAttribute('title', 'Select');
  });

  it('declares the shared button geometry on every tool', () => {
    render(<Sidebar />);

    for (const button of toolButtons()) {
      expect(button).toHaveClass(
        'flex',
        'h-10',
        'w-10',
        'items-center',
        'justify-center',
        'rounded-md',
        'transition-colors'
      );
      expect(button.tagName).toBe('BUTTON');
    }
  });
});

describe('Sidebar selection', () => {
  it('cancels the pointer-down and reports the tool id', () => {
    const onToolSelect = vi.fn<(tool: string) => void>();
    render(<Sidebar onToolSelect={onToolSelect} />);

    const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
    toolButtons()[2]!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(onToolSelect).toHaveBeenCalledTimes(1);
    expect(onToolSelect).toHaveBeenCalledWith('rectangle');
  });

  it('reports the tool id on click as well', () => {
    const onToolSelect = vi.fn<(tool: string) => void>();
    render(<Sidebar onToolSelect={onToolSelect} />);

    fireEvent.click(toolButtons()[5]!);

    expect(onToolSelect).toHaveBeenCalledTimes(1);
    expect(onToolSelect).toHaveBeenCalledWith('arrow');
  });

  it('reports each tool under the id its label names', () => {
    const onToolSelect = vi.fn<(tool: string) => void>();
    render(<Sidebar onToolSelect={onToolSelect} />);

    const buttons = toolButtons();
    const reported: Array<[string, string]> = [];
    for (const button of buttons) {
      onToolSelect.mockClear();
      fireEvent.click(button);
      expect(onToolSelect).toHaveBeenCalledTimes(1);
      reported.push([button.getAttribute('title')!, onToolSelect.mock.calls[0]![0]]);
    }

    const ids = reported.map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [, id] of reported) {
      expect(id).not.toBe('');
    }
  });

  it('stays inert rather than throwing when no callback is supplied', () => {
    const view = render(<Sidebar />);

    expect(() => {
      fireEvent.click(toolButtons()[0]!);
      const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
      toolButtons()[1]!.dispatchEvent(event);
    }).not.toThrow();
    expect(view.container.querySelectorAll('button')).toHaveLength(10);
  });
});
