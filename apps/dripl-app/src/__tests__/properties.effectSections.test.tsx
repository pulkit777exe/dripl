import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import {
  ActionsSection,
  GlobalExportSection,
  LayersSection,
  OpacitySection,
} from '@/components/canvas/properties/EffectSections';
import { ArrangeSection } from '@/components/canvas/properties/ArrangeSection';
import type { DriplElement } from '@dripl/common';

function element(id: string, overrides: Partial<DriplElement> = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    strokeStyle: 'solid',
    version: 1,
    versionNonce: 1,
    ...overrides,
  } as DriplElement;
}

function seedElements(elements: DriplElement[], selectedIds: string[]) {
  act(() => {
    useCanvasStore.setState({
      elements: [],
      elementsById: new Map(),
      past: [],
      future: [],
      spatialVersion: 0,
      spatialChangedIds: [],
      spatialChangedIdsVersion: 0,
    });
    useCanvasStore.getState().setElements(elements, { skipHistory: true });
    useCanvasStore.getState().setSelectedIds(new Set(selectedIds));
  });
}

function ordered(id: string, index: string, overrides: Partial<DriplElement> = {}): DriplElement {
  return element(id, { fractionalIndex: index, ...overrides });
}

function drawOrder(): string[] {
  return useCanvasStore.getState().elements.map(el => el.id);
}

beforeEach(() => {
  useCanvasStore.setState({
    canvasBackground: null,
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    past: [],
    future: [],
    spatialVersion: 0,
    spatialChangedIds: [],
    spatialChangedIdsVersion: 0,
  });
});

describe('LayersSection ordering', () => {
  it('sends the selection to the back and brings it to the front', () => {
    const [a, b, c] = [
      ordered('a', 'a0'),
      ordered('b', 'a1', { x: 200 }),
      ordered('c', 'a2', { x: 400 }),
    ];
    seedElements([a, b, c], ['b']);
    expect(drawOrder()).toEqual(['a', 'b', 'c']);

    const { unmount } = render(<LayersSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(drawOrder()).toEqual(['b', 'a', 'c']);

    fireEvent.click(screen.getByRole('button', { name: 'Bring to front' }));
    expect(drawOrder()).toEqual(['a', 'c', 'b']);
    unmount();
  });

  it('steps the selection one position at a time', () => {
    const [a, b, c, d] = [
      ordered('a', 'a0'),
      ordered('b', 'a1', { x: 200 }),
      ordered('c', 'a2', { x: 400 }),
      ordered('d', 'a3', { x: 600 }),
    ];
    seedElements([a, b, c, d], ['c']);

    const { unmount } = render(<LayersSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Send backward' }));
    expect(drawOrder()).toEqual(['a', 'c', 'b', 'd']);

    fireEvent.click(screen.getByRole('button', { name: 'Bring forward' }));
    expect(drawOrder()).toEqual(['a', 'b', 'c', 'd']);

    fireEvent.click(screen.getByRole('button', { name: 'Send backward' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send backward' }));
    expect(drawOrder()).toEqual(['c', 'a', 'b', 'd']);
    unmount();
  });

  it('moves the entire selection together', () => {
    const a = ordered('a', 'a0');
    const b = ordered('b', 'a1');
    const c = ordered('c', 'a2');
    seedElements([a, b, c], ['b', 'c']);

    render(<LayersSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(drawOrder()).toEqual(['b', 'c', 'a']);
  });

  it('does nothing when no element is selected', () => {
    const [a, b] = [ordered('a', 'a0'), ordered('b', 'a1', { x: 200 })];
    seedElements([a, b], []);

    const { unmount } = render(<LayersSection />);

    for (const name of ['Send to back', 'Send backward', 'Bring forward', 'Bring to front']) {
      const button = screen.getByRole('button', { name });
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(drawOrder()).toEqual(['a', 'b']);
    unmount();
  });
});

describe('OpacitySection', () => {
  it('writes a 0..1 fraction to updateProp', () => {
    const updateProp = vi.fn<(property: string, value: unknown) => void>();
    const selected = element('a');
    render(<OpacitySection selectedElement={selected} updateProp={updateProp} />);

    const slider = screen.getByRole('slider') as HTMLInputElement;
    expect(slider.value).toBe('100');

    fireEvent.change(slider, { target: { value: '35' } });

    expect(updateProp).toHaveBeenCalledTimes(1);
    expect(updateProp).toHaveBeenCalledWith('opacity', 0.35);
  });

  it('rounds the stored opacity for display and for the slider value', () => {
    const updateProp = vi.fn<(property: string, value: unknown) => void>();
    render(
      <OpacitySection selectedElement={element('a', { opacity: 0.456 })} updateProp={updateProp} />
    );

    expect(screen.getByRole('slider')).toHaveValue('46');
    expect(screen.getByText('46')).toBeInTheDocument();
  });

  it('renders at full opacity and stays inert with nothing selected', () => {
    const updateProp = vi.fn<(property: string, value: unknown) => void>();
    render(<OpacitySection selectedElement={null} updateProp={updateProp} />);

    const slider = screen.getByRole('slider') as HTMLInputElement;
    expect(slider).toHaveValue('100');
    expect(slider.min).toBe('0');
    expect(slider.max).toBe('100');

    fireEvent.change(slider, { target: { value: '10' } });
    expect(updateProp).not.toHaveBeenCalled();
  });

  it('falls back to full opacity when the field is absent', () => {
    const withoutOpacity = element('a');
    delete (withoutOpacity as Partial<DriplElement>).opacity;
    render(
      <OpacitySection
        selectedElement={withoutOpacity}
        updateProp={vi.fn<(property: string, value: unknown) => void>()}
      />
    );

    expect(screen.getByRole('slider')).toHaveValue('100');
    expect(screen.getByText('100')).toBeInTheDocument();
  });
});

describe('ArrangeSection', () => {
  it('aligns horizontally and vertically with the right mode per button', () => {
    const { unmount } = render(<ArrangeSection />);

    const freshScene = () =>
      seedElements(
        [
          element('a', { width: 100, height: 100, strokeWidth: 0 }),
          element('b', { x: 200, y: 300, width: 60, height: 80, strokeWidth: 0 }),
        ],
        ['a', 'b']
      );
    const xs = () => useCanvasStore.getState().elements.map(el => el.x);
    const rightEdges = () => useCanvasStore.getState().elements.map(el => el.x + el.width);
    const xCentres = () => useCanvasStore.getState().elements.map(el => el.x + el.width / 2);
    const yCentres = () => useCanvasStore.getState().elements.map(el => el.y + el.height / 2);

    freshScene();
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));
    expect(xs()).toEqual([0, 0]);

    freshScene();
    fireEvent.click(screen.getByRole('button', { name: 'Align right' }));
    expect(rightEdges()).toEqual([260, 260]);

    freshScene();
    fireEvent.click(screen.getByRole('button', { name: 'Align horizontal centers' }));
    expect(xCentres()).toEqual([130, 130]);

    freshScene();
    fireEvent.click(screen.getByRole('button', { name: 'Align vertical centers' }));
    expect(yCentres()).toEqual([190, 190]);
    unmount();
  });

  it('reads the selection from the store rather than from props', () => {
    seedElements([element('a'), element('b', { x: 200 })], ['a', 'b']);
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));

    expect(new Set(useCanvasStore.getState().elements.map(el => el.x)).size).toBe(1);
  });
});

describe('ActionsSection', () => {
  it('routes duplicate, delete and export to their own callbacks', () => {
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();
    const onExport = vi.fn();

    render(<ActionsSection onDuplicate={onDuplicate} onDelete={onDelete} onExport={onExport} />);

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('renders with only the required export callback', () => {
    const onExport = vi.fn();
    render(<ActionsSection onExport={onExport} />);

    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }))).not.toThrow();
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Delete' }))).not.toThrow();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('marks only the delete action as dangerous', () => {
    render(<ActionsSection onDuplicate={vi.fn()} onDelete={vi.fn()} onExport={vi.fn()} />);

    const del = screen.getByRole('button', { name: 'Delete' });
    fireEvent.mouseEnter(del);
    expect(del.style.color).toBe('var(--color-destructive)');

    const dup = screen.getByRole('button', { name: 'Duplicate' });
    fireEvent.mouseEnter(dup);
    expect(dup.style.color).not.toBe('var(--color-destructive)');
  });

  it('separates the actions from the editing sections with a divider', () => {
    const { container } = render(<ActionsSection onExport={vi.fn()} />);

    const divider = container.querySelector('div.h-px') as HTMLElement | null;
    expect(divider).not.toBeNull();
    expect(divider?.style.backgroundColor).toBe('var(--color-panel-divider)');
  });
});

describe('GlobalExportSection', () => {
  it('renders a full-width export button below a top border', () => {
    const { container } = render(<GlobalExportSection onExport={vi.fn()} />);

    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.borderTop).toBe('1px solid var(--color-panel-divider)');
    expect(wrapper.className).toContain('pt-2');

    const button = screen.getByRole('button', { name: 'Export' });
    expect(button.className).toContain('w-full');
    expect(button.style.border).toBe('1px solid var(--color-panel-border)');
  });

  it('tints the export button on hover and restores it on leave', () => {
    const onExport = vi.fn();
    render(<GlobalExportSection onExport={onExport} />);

    const button = screen.getByRole('button', { name: 'Export' });
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-bg)');

    fireEvent.mouseEnter(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-hover)');

    fireEvent.mouseLeave(button);
    expect(button.style.backgroundColor).toBe('var(--color-panel-btn-bg)');

    fireEvent.click(button);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('stays available with nothing selected', () => {
    seedElements([], []);
    const onExport = vi.fn();
    render(<GlobalExportSection onExport={onExport} />);

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));

    expect(onExport).toHaveBeenCalledTimes(1);
    expect(useCanvasStore.getState().selectedIds.size).toBe(0);
  });
});
