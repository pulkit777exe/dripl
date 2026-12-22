import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  ARRANGE_BUTTON_CLASS,
  BACKGROUND_COLORS,
  RowBtn,
  SectionLabel,
  STROKE_COLORS,
  ActionBtn,
} from '@/components/canvas/properties/PanelPrimitives';

function renderRowBtn(active: boolean) {
  const onClick = vi.fn();
  const { container } = render(
    <RowBtn active={active} onClick={onClick} title="Solid">
      S
    </RowBtn>
  );
  const button = container.querySelector('button') as HTMLButtonElement;
  return { button, onClick };
}

function renderActionBtn(options: { danger?: boolean; onClick?: () => void } = {}) {
  const onClick = options.onClick ?? vi.fn();
  const { container } = render(
    <ActionBtn onClick={onClick} title="Delete" danger={options.danger}>
      X
    </ActionBtn>
  );
  const button = container.querySelector('button') as HTMLButtonElement;
  return { button, onClick };
}

describe('SectionLabel (panel primitive)', () => {
  it('renders an uppercase, semibold label styled with the panel token', () => {
    render(<SectionLabel>Opacity</SectionLabel>);

    const label = screen.getByText('Opacity');
    expect(label.tagName).toBe('LABEL');
    expect(label.className).toBe('text-[11px] font-semibold uppercase tracking-wider select-none');
    expect(label.style.color).toBe('var(--color-panel-label)');
    expect(label.className).toContain('select-none');
  });

  it('renders non-string children', () => {
    render(
      <SectionLabel>
        <span data-testid="nested">Nested</span>
      </SectionLabel>
    );

    expect(screen.getByTestId('nested')).toHaveTextContent('Nested');
  });
});

describe('RowBtn styling', () => {
  it('paints the active branch with the active tokens and the inactive with its own', () => {
    const { button: active } = renderRowBtn(true);
    expect(active.style.backgroundColor).toBe('var(--color-panel-btn-active)');
    expect(active.style.color).toBe('var(--color-panel-btn-active-text, #fff)');
    expect(active.style.boxShadow).toBe('inset 0 1px 2px rgba(0,0,0,0.15)');

    const { button: inactive } = renderRowBtn(false);
    expect(inactive.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
    expect(inactive.style.color).toBe('var(--color-panel-text)');
    expect(inactive.style.boxShadow).toBe('');
  });

  it('tints an inactive button on hover and restores it on leave', () => {
    const { button } = renderRowBtn(false);

    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-hover)');

    fireEvent.mouseLeave(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
  });

  it('leaves an active button untouched by hover', () => {
    const { button } = renderRowBtn(true);

    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-active)');

    fireEvent.mouseLeave(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-active)');
  });

  it('forwards the click handler and the title, and flexes to fill the row', () => {
    const { button, onClick } = renderRowBtn(false);

    expect(button.getAttribute('title')).toBe('Solid');
    expect(button.className).toContain('flex-1');
    expect(button.className).toContain('h-7');

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('omits the title attribute when none was supplied', () => {
    const { container } = render(
      <RowBtn active={false} onClick={vi.fn()}>
        S
      </RowBtn>
    );

    expect(container.querySelector('button')).not.toHaveAttribute('title');
  });
});

describe('ActionBtn styling', () => {
  it('rests on the neutral tokens, danger or not', () => {
    const { button: danger } = renderActionBtn({ danger: true });
    expect(danger.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
    expect(danger.style.color).toBe('var(--color-panel-text)');

    const { button: plain } = renderActionBtn();
    expect(plain.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
    expect(plain.style.color).toBe('var(--color-panel-text)');
  });

  it('tints and recolours a danger button on hover, then restores both on leave', () => {
    const { button } = renderActionBtn({ danger: true });

    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('rgba(224, 49, 49, 0.15)');
    expect(button.style.color).toBe('var(--color-destructive)');

    fireEvent.mouseLeave(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
    expect(button.style.color).toBe('var(--color-panel-text)');
  });

  it('tints a plain button with the neutral hover token', () => {
    const { button } = renderActionBtn();

    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-hover)');
    expect(button.style.color).not.toBe('var(--color-destructive)');

    fireEvent.mouseLeave(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-bg)');
  });

  it('has no active guard, so a non-danger button still tints on hover', () => {
    const { button } = renderActionBtn();

    expect('active' in button).toBe(false);
    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-hover)');
  });

  it('renders a handler-less, title-less button without spurious attributes', () => {
    const { container } = render(<ActionBtn>x</ActionBtn>);

    const button = container.querySelector('button') as HTMLButtonElement;
    expect(button).toHaveTextContent('x');
    expect(button).not.toHaveAttribute('title');
    expect(() => fireEvent.click(button)).not.toThrow();
  });
});

describe('Panel palette constants', () => {
  it('offers eight distinct stroke colours including black and white', () => {
    expect(STROKE_COLORS).toHaveLength(8);
    const values = STROKE_COLORS.map(c => c.value);
    expect(new Set(values).size).toBe(8);
    expect(values).toContain('#1e1e1e');
    expect(values).toContain('#ffffff');
    expect(values.slice(0, 5)).toEqual(['#1e1e1e', '#e03131', '#2f9e44', '#1971c2', '#f08c00']);
    for (const entry of STROKE_COLORS) {
      expect(entry.label.length).toBeGreaterThan(0);
    }
    const labels = STROKE_COLORS.map(c => c.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toEqual(['Black', 'Red', 'Green', 'Blue', 'Yellow', 'Purple', 'Pink', 'White']);
  });

  it('offers a transparent "None" background followed by five tints', () => {
    expect(BACKGROUND_COLORS).toHaveLength(6);
    expect(BACKGROUND_COLORS[0]).toEqual({ value: 'transparent', label: 'None' });
    const values = BACKGROUND_COLORS.map(c => c.value);
    expect(new Set(values).size).toBe(6);
    expect(values.slice(1)).not.toContain('transparent');
    expect(BACKGROUND_COLORS.map(c => c.label)).toEqual([
      'None',
      'Light Red',
      'Light Green',
      'Light Blue',
      'Light Yellow',
      'Light Purple',
    ]);
    expect(values.slice(1)).toEqual(['#ffc9c9', '#b2f2bb', '#a5d8ff', '#ffec99', '#d0bfff']);
  });

  it('exports the shared arrange button class verbatim', () => {
    expect(ARRANGE_BUTTON_CLASS).toContain('min-h-9');
    expect(ARRANGE_BUTTON_CLASS).toContain('disabled:opacity-40');
  });
});
