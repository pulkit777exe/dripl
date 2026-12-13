import { fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoizedSelectionOverlay,
  SelectionOverlay,
  type ResizeHandle,
} from '@/components/canvas/SelectionOverlay';
import type { DriplElement } from '@dripl/common';

function rect(id: string, overrides: Partial<DriplElement> = {}): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 0,
    opacity: 1,
    version: 1,
    versionNonce: 1,
    ...overrides,
  } as DriplElement;
}

function arrow(id: string, points: Array<{ x: number; y: number }>): DriplElement {
  return {
    id,
    type: 'arrow',
    x: 100,
    y: 50,
    width: points[points.length - 1]!.x,
    height: points[points.length - 1]!.y,
    points,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    version: 1,
    versionNonce: 1,
  } as unknown as DriplElement;
}

type ResizeStart = ReturnType<typeof vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>>;

let renderCount = 0;

function counted<T extends object>(value: T): T {
  return new Proxy(value, {
    get(target, prop, receiver) {
      if (prop === 'filter') renderCount += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
}

beforeEach(() => {
  renderCount = 0;
});

function tracked(elements: DriplElement[]): { elements: DriplElement[]; renders: () => number } {
  let filters = 0;
  const proxy = new Proxy(elements, {
    get(target, prop, receiver) {
      if (prop === 'filter') filters += 1;
      return Reflect.get(target, prop, receiver);
    },
  });
  return { elements: proxy, renders: () => filters };
}

type OverlayProps = React.ComponentProps<typeof SelectionOverlay>;

function propsFor(elements: DriplElement[], overrides: Partial<OverlayProps> = {}): OverlayProps {
  return {
    zoom: 1,
    panX: 0,
    panY: 0,
    elements,
    selectedIds: new Set(['a']),
    onResizeStart: vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>(),
    onRotateStart: vi.fn<(e: React.PointerEvent) => void>(),
    marqueeSelection: null,
    ...overrides,
  };
}

function stableProps(elements: DriplElement[]): OverlayProps {
  return propsFor(elements);
}

describe('MemoizedSelectionOverlay comparator', () => {
  it('re-renders when the viewport changes', () => {
    const { elements, renders } = tracked([rect('a')]);
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const onRotateStart = vi.fn<(e: React.PointerEvent) => void>();
    const base = { ...stableProps(elements), onResizeStart, onRotateStart };
    const build = (overrides: Partial<OverlayProps>) => ({ ...base, ...overrides });

    const { rerender } = render(<MemoizedSelectionOverlay {...build({})} />);
    expect(renders()).toBe(1);

    rerender(<MemoizedSelectionOverlay {...build({ zoom: 2 })} />);
    expect(renders()).toBe(2);

    rerender(<MemoizedSelectionOverlay {...build({ zoom: 2, panX: 40 })} />);
    expect(renders()).toBe(3);

    rerender(<MemoizedSelectionOverlay {...build({ zoom: 2, panX: 40, panY: 5 })} />);
    expect(renders()).toBe(4);
  });

  it('skips the render when every field is unchanged', () => {
    const { elements, renders } = tracked([rect('a')]);
    const base = stableProps(elements);

    const { rerender } = render(<MemoizedSelectionOverlay {...base} />);
    expect(renders()).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      rerender(<MemoizedSelectionOverlay {...{ ...base }} />);
    }
    expect(renders()).toBe(1);
  });

  it('re-renders when the elements array identity changes', () => {
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const onRotateStart = vi.fn<(e: React.PointerEvent) => void>();

    const first = tracked([rect('a')]);
    const second = tracked([rect('a')]);

    const { rerender } = render(
      <MemoizedSelectionOverlay {...propsFor(first.elements, { onResizeStart, onRotateStart })} />
    );
    expect(first.renders()).toBe(1);

    rerender(
      <MemoizedSelectionOverlay {...propsFor(second.elements, { onResizeStart, onRotateStart })} />
    );
    expect(second.renders()).toBe(1);
  });

  it('re-renders when the selectedIds set identity changes', () => {
    const { elements, renders } = tracked([rect('a'), rect('b')]);
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const onRotateStart = vi.fn<(e: React.PointerEvent) => void>();

    const { rerender } = render(
      <MemoizedSelectionOverlay
        {...propsFor(elements, {
          onResizeStart,
          onRotateStart,
          selectedIds: new Set(['a']),
        })}
      />
    );
    expect(renders()).toBe(1);

    rerender(
      <MemoizedSelectionOverlay
        {...propsFor(elements, {
          onResizeStart,
          onRotateStart,
          selectedIds: new Set(['a', 'b']),
        })}
      />
    );
    expect(renders()).toBe(2);
  });

  const identityCases: Array<[string, () => Partial<OverlayProps>]> = [
    ['elements', () => ({ elements: counted([rect('a'), rect('b', { x: 50 })]) })],
    ['selectedIds', () => ({ selectedIds: new Set(['a', 'b']) })],
    [
      'onResizeStart',
      () => ({ onResizeStart: vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>() }),
    ],
    ['onRotateStart', () => ({ onRotateStart: vi.fn<(e: React.PointerEvent) => void>() })],
    [
      'marqueeSelection',
      () => ({ marqueeSelection: { start: { x: 0, y: 0 }, end: { x: 5, y: 5 }, active: false } }),
    ],
    ['zoom', () => ({ zoom: 3 })],
    ['panX', () => ({ panX: 17 })],
    ['panY', () => ({ panY: 23 })],
  ];

  it.each(identityCases)('re-renders when only %s changes', (field, patch) => {
    const base = { ...stableProps(counted([rect('a')])), elements: counted([rect('a')]) };
    const before = renderCount;

    const { rerender } = render(<MemoizedSelectionOverlay {...base} />);
    expect(renderCount - before).toBe(1);

    rerender(<MemoizedSelectionOverlay {...{ ...base }} />);
    expect(renderCount - before, `baseline re-render must skip`).toBe(1);

    rerender(<MemoizedSelectionOverlay {...{ ...base, ...patch() }} />);
    expect(renderCount - before, `${field} alone must invalidate the memo`).toBe(2);
  });

  it('recovers from a hidden marquee state when the prop clears', () => {
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const onRotateStart = vi.fn<(e: React.PointerEvent) => void>();
    const marquee = { start: { x: 0, y: 0 }, end: { x: 5, y: 5 }, active: true };

    const { container, rerender } = render(
      <MemoizedSelectionOverlay
        {...propsFor([rect('a')], { onResizeStart, onRotateStart, marqueeSelection: marquee })}
      />
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <MemoizedSelectionOverlay
        {...propsFor([rect('a')], {
          onResizeStart,
          onRotateStart,
          marqueeSelection: { ...marquee, active: false },
        })}
      />
    );

    expect(container).not.toBeEmptyDOMElement();
    expect(container.querySelector('.dripl-rotate-handle')).not.toBeNull();
  });
});

describe('SelectionOverlay corner handle identities', () => {
  function renderSingle(onResizeStart: ResizeStart) {
    const utils = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a')]}
        selectedIds={new Set(['a'])}
        onResizeStart={onResizeStart}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );
    return { ...utils, onResizeStart };
  }

  it('reports the matching id from all four single-selection corners', () => {
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const { container } = renderSingle(onResizeStart);

    const pairs: Array<[string, ResizeHandle]> = [
      ['nw-handle', 'nw'],
      ['ne-handle', 'ne'],
      ['se-handle', 'se'],
      ['sw-handle', 'sw'],
    ];

    for (const [className, expected] of pairs) {
      const node = container.querySelector(`.${className}`) as HTMLElement;
      expect(node).not.toBeNull();
      fireEvent.pointerDown(node);
      const call = onResizeStart.mock.calls.at(-1);
      expect(call?.[0]).toBe(expected);
    }
    expect(onResizeStart).toHaveBeenCalledTimes(4);
  });

  it('reports the matching id from all four group-box corners', () => {
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const { container } = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a'), rect('b', { x: 300, y: 300 })]}
        selectedIds={new Set(['a', 'b'])}
        onResizeStart={onResizeStart}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );

    const pairs: Array<[string, ResizeHandle]> = [
      ['nw-handle', 'nw'],
      ['ne-handle', 'ne'],
      ['se-handle', 'se'],
      ['sw-handle', 'sw'],
    ];

    for (const [className, expected] of pairs) {
      const node = container.querySelector(`.${className}`) as HTMLElement;
      expect(node).not.toBeNull();
      fireEvent.pointerDown(node);
      expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe(expected);
    }
    expect(onResizeStart).toHaveBeenCalledTimes(4);
  });

  it('keeps the group box unrotated and dashed while elements carry solid frames', () => {
    const { container } = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a', { angle: Math.PI / 6 }), rect('b', { x: 300, y: 300 })]}
        selectedIds={new Set(['a', 'b'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );

    const box = container.querySelector<HTMLElement>('div[style*="dashed"]');
    expect(box).not.toBeNull();
    expect(box?.style.transform).toBe('');

    const individual = container.querySelector<HTMLElement>('div[style*="opacity: 0.45"]');
    expect(individual).not.toBeNull();
    expect(individual?.style.transform).toBe(`translate(-50%, -50%) rotate(${Math.PI / 6}rad)`);
    expect(individual?.style.zIndex).toBe('9');
    expect(box?.style.zIndex).toBe('10');
  });
});

describe('SelectionOverlay visibility guards', () => {
  it('renders nothing for an empty selection, an absent element, or an active marquee', () => {
    const emptySelection = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a')]}
        selectedIds={new Set()}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );
    expect(emptySelection.container).toBeEmptyDOMElement();
    emptySelection.unmount();

    const missingElement = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[]}
        selectedIds={new Set(['ghost'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );
    expect(missingElement.container).toBeEmptyDOMElement();
    missingElement.unmount();

    const marqueeActive = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a')]}
        selectedIds={new Set(['a'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
        marqueeSelection={{ start: { x: 0, y: 0 }, end: { x: 9, y: 9 }, active: true }}
      />
    );
    expect(marqueeActive.container).toBeEmptyDOMElement();

    marqueeActive.rerender(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[rect('a')]}
        selectedIds={new Set(['a'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
        marqueeSelection={{ start: { x: 0, y: 0 }, end: { x: 9, y: 9 }, active: false }}
      />
    );
    expect(marqueeActive.container).not.toBeEmptyDOMElement();
  });
});

describe('SelectionOverlay linear handle hit targets', () => {
  const polyline = arrow('line-1', [
    { x: 0, y: 0 },
    { x: 40, y: 20 },
    { x: 90, y: 0 },
    { x: 140, y: 60 },
  ]);

  function renderLine() {
    const onResizeStart = vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>();
    const utils = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[polyline]}
        selectedIds={new Set(['line-1'])}
        onResizeStart={onResizeStart}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );
    return { ...utils, onResizeStart };
  }

  it('gives endpoints, midpoints and inserts three distinct classes and hit targets', () => {
    const { container, onResizeStart } = renderLine();

    const endpoints = container.querySelectorAll<HTMLElement>('.dripl-linear-handle');
    const mids = container.querySelectorAll<HTMLElement>('.dripl-linear-mid-handle');
    const inserts = container.querySelectorAll<HTMLElement>('.dripl-linear-insert-handle');
    expect(endpoints).toHaveLength(2);
    expect(mids).toHaveLength(2);
    expect(inserts).toHaveLength(3);

    for (const node of inserts) expect(node).toHaveTextContent('+');
    for (const node of [...endpoints, ...mids]) expect(node.textContent).toBe('');

    fireEvent.pointerDown(endpoints[0]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-start');
    fireEvent.pointerDown(endpoints[1]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-end');
    fireEvent.pointerDown(mids[0]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-point-1');
    fireEvent.pointerDown(mids[1]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-point-2');
    fireEvent.pointerDown(inserts[0]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-insert-1');
    fireEvent.pointerDown(inserts[2]!);
    expect(onResizeStart.mock.calls.at(-1)?.[0]).toBe('arrow-insert-3');
  });

  it('renders an empty handle set for a single-point linear element', () => {
    const { container } = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[arrow('line-1', [{ x: 0, y: 0 }])]}
        selectedIds={new Set(['line-1'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );

    const box = container.firstElementChild as HTMLElement;
    expect(box).not.toBeNull();
    expect(box.style.borderStyle).toBe('');
    expect(container.querySelectorAll('[class*="dripl-linear"]')).toHaveLength(0);
  });

  it('tolerates a linear element with no points property at all', () => {
    const bare = {
      ...rect('line-1'),
      type: 'line',
    } as DriplElement;

    const { container } = render(
      <SelectionOverlay
        zoom={1}
        panX={0}
        panY={0}
        elements={[bare]}
        selectedIds={new Set(['line-1'])}
        onResizeStart={vi.fn<(handle: ResizeHandle, e: React.PointerEvent) => void>()}
        onRotateStart={vi.fn<(e: React.PointerEvent) => void>()}
      />
    );

    expect(container.firstElementChild).not.toBeNull();
    expect(container.querySelectorAll('[class*="dripl-linear"]')).toHaveLength(0);
  });

  it('centres each handle on its point using the per-kind offset', () => {
    const { container } = renderLine();

    const start = container.querySelector<HTMLElement>('.dripl-linear-handle');
    const mid = container.querySelector<HTMLElement>('.dripl-linear-mid-handle');
    const insert = container.querySelector<HTMLElement>('.dripl-linear-insert-handle');
    expect(start).not.toBeNull();
    expect(mid).not.toBeNull();
    expect(insert).not.toBeNull();

    expect(parseFloat(start!.style.left)).toBeCloseTo(14 - 6, 6);
    expect(parseFloat(start!.style.top)).toBeCloseTo(14 - 6, 6);
    expect(parseFloat(mid!.style.left)).toBeCloseTo(54 - 5, 6);
    expect(parseFloat(insert!.style.left)).toBeCloseTo(34 - 5, 6);
  });
});
