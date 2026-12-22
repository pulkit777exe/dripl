import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/lib/store';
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
    fractionalIndex: `a${id}`,
    ...overrides,
  } as DriplElement;
}

function seed(elements: DriplElement[]) {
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
    useCanvasStore.getState().setSelectedIds(new Set(elements.map(el => el.id)));
  });
}

function trio() {
  return [
    element('a', { x: 0, y: 0, width: 40, height: 40 }),
    element('b', { x: 200, y: 300, width: 80, height: 20 }),
    element('c', { x: 500, y: 100, width: 20, height: 60 }),
  ];
}

function byId(id: string) {
  const found = useCanvasStore.getState().elements.find(el => el.id === id);
  if (!found) throw new Error(`element ${id} is missing from the store`);
  return found;
}

beforeEach(() => {
  useCanvasStore.setState({ canvasBackground: null });
});

describe('ArrangeSection grid structure', () => {
  it('exposes the section by the label the panel gates on', () => {
    seed(trio());
    render(<ArrangeSection />);

    expect(screen.getByLabelText('Align and distribute selected elements')).toBeInTheDocument();
    expect(screen.getByText('Arrange')).toBeInTheDocument();
  });

  it('gives every button a matching title and accessible label', () => {
    seed(trio());
    render(<ArrangeSection />);

    const expected: Array<[string, string, string]> = [
      ['Align left', 'Align left', 'L'],
      ['Align horizontal centers', 'Align horizontal centers', 'C'],
      ['Align right', 'Align right', 'R'],
      ['Align top', 'Align top', 'T'],
      ['Align vertical centers', 'Align vertical centers', 'M'],
      ['Align bottom', 'Align bottom', 'B'],
      ['Distribute horizontally', 'Distribute horizontally', 'Distribute H'],
      ['Distribute vertically', 'Distribute vertically', 'Distribute V'],
    ];

    for (const [label, title] of expected) {
      const button = screen.getByRole('button', { name: label });
      expect(button.getAttribute('title')).toBe(title);
      expect(button.querySelector('svg')).not.toBeNull();
    }
    expect(screen.getAllByRole('button')).toHaveLength(8);
  });

  it('lays the controls out as a 3x2 grid above a 2-column distribute row', () => {
    seed(trio());
    const { container } = render(<ArrangeSection />);

    const grids = container.querySelectorAll('div.grid');
    expect(grids).toHaveLength(2);
    expect(grids[0]?.className).toContain('grid-cols-3');
    expect(grids[1]?.className).toContain('grid-cols-2');
    expect(grids[0]?.querySelectorAll('button')).toHaveLength(6);
    expect(grids[1]?.querySelectorAll('button')).toHaveLength(2);
  });

  it('marks every button type=button so none can submit a form', () => {
    seed(trio());
    render(<ArrangeSection />);

    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('type')).toBe('button');
    }
  });
});

describe('ArrangeSection horizontal alignment', () => {
  it('aligns left edges', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));

    expect(new Set(useCanvasStore.getState().elements.map(el => el.x)).size).toBe(1);
    expect(byId('a').x).toBe(0);
  });

  it('aligns horizontal centres', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align horizontal centers' }));

    const centres = useCanvasStore.getState().elements.map(el => el.x + el.width / 2);
    expect(new Set(centres).size).toBe(1);
    expect(new Set(useCanvasStore.getState().elements.map(el => el.x)).size).toBe(3);
  });

  it('aligns right edges', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align right' }));

    const rights = useCanvasStore.getState().elements.map(el => el.x + el.width);
    expect(new Set(rights).size).toBe(1);
  });
});

describe('ArrangeSection vertical alignment', () => {
  it('aligns top edges', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align top' }));

    expect(new Set(useCanvasStore.getState().elements.map(el => el.y)).size).toBe(1);
    expect(byId('a').y).toBe(0);
  });

  it('aligns vertical centres', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align vertical centers' }));

    const middles = useCanvasStore.getState().elements.map(el => el.y + el.height / 2);
    expect(new Set(middles).size).toBe(1);
    expect(new Set(useCanvasStore.getState().elements.map(el => el.y)).size).toBe(3);
  });

  it('aligns bottom edges', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Align bottom' }));

    const bottoms = useCanvasStore.getState().elements.map(el => el.y + el.height);
    expect(new Set(bottoms).size).toBe(1);
  });

  it('leaves the other axis untouched', () => {
    seed(trio());
    render(<ArrangeSection />);

    const before = useCanvasStore.getState().elements.map(el => el.y);
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));
    expect(useCanvasStore.getState().elements.map(el => el.y)).toEqual(before);

    const xs = useCanvasStore.getState().elements.map(el => el.x);
    fireEvent.click(screen.getByRole('button', { name: 'Align top' }));
    expect(useCanvasStore.getState().elements.map(el => el.x)).toEqual(xs);
  });
});

describe('ArrangeSection distribute', () => {
  it('equalises horizontal gaps', () => {
    seed(trio());
    render(<ArrangeSection />);

    fireEvent.click(screen.getByRole('button', { name: 'Distribute horizontally' }));

    const sorted = [...useCanvasStore.getState().elements].sort((a, b) => a.x - b.x);
    const gaps = sorted.slice(1).map((el, i) => el.x - (sorted[i]!.x + sorted[i]!.width));
    expect(new Set(gaps.map(g => Math.round(g)))).toHaveLength(1);
    expect(sorted[0]?.x).toBe(0);
    expect(sorted.at(-1)?.x).toBe(500);
  });

  it('equalises vertical gaps and leaves x alone', () => {
    seed(trio());
    render(<ArrangeSection />);

    const xs = useCanvasStore.getState().elements.map(el => el.x);
    fireEvent.click(screen.getByRole('button', { name: 'Distribute vertically' }));

    expect(useCanvasStore.getState().elements.map(el => el.x)).toEqual(xs);

    const sorted = [...useCanvasStore.getState().elements].sort((a, b) => a.y - b.y);
    const gaps = sorted.slice(1).map((el, i) => el.y - (sorted[i]!.y + sorted[i]!.height));
    expect(new Set(gaps.map(g => Math.round(g)))).toHaveLength(1);
  });

  it('is a no-op below three selected elements', () => {
    seed([trio()[0]!, trio()[1]!]);
    render(<ArrangeSection />);

    const before = useCanvasStore.getState().elements.map(el => ({ id: el.id, x: el.x, y: el.y }));

    for (const name of ['Distribute horizontally', 'Distribute vertically']) {
      expect(() => fireEvent.click(screen.getByRole('button', { name }))).not.toThrow();
    }

    expect(useCanvasStore.getState().elements.map(el => ({ id: el.id, x: el.x, y: el.y }))).toEqual(
      before
    );
  });
});

describe('ArrangeSection with an empty selection', () => {
  it('leaves all eight controls inert with nothing selected', () => {
    seed(trio());
    act(() => {
      useCanvasStore.getState().setSelectedIds(new Set());
    });
    render(<ArrangeSection />);

    const before = useCanvasStore.getState().elements.map(el => ({ id: el.id, x: el.x, y: el.y }));

    for (const button of screen.getAllByRole('button')) {
      expect(() => fireEvent.click(button)).not.toThrow();
    }

    expect(useCanvasStore.getState().elements.map(el => ({ id: el.id, x: el.x, y: el.y }))).toEqual(
      before
    );
  });

  it('is a no-op for align with a single selected element', () => {
    seed(trio());
    act(() => {
      useCanvasStore.getState().setSelectedIds(new Set(['b']));
    });
    render(<ArrangeSection />);

    const before = useCanvasStore.getState().elements.map(el => el.x);
    fireEvent.click(screen.getByRole('button', { name: 'Align left' }));

    expect(useCanvasStore.getState().elements.map(el => el.x)).toEqual(before);
  });

  it('renders every control enabled regardless of selection size', () => {
    seed(trio());
    render(<ArrangeSection />);

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(8);
    for (const button of buttons) {
      expect(button).toBeEnabled();
    }
  });
});
