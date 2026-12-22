import { beforeEach, describe, expect, it } from 'vitest';
import { DriplElementSchema, type LinearElement } from '@dripl/common';
import { chartElements, parseChartData } from '@/lib/canvas/chart-data';
import { findEditableChart, replaceChart } from '@/lib/canvas/edit-chart';
import { useCanvasStore } from '@/lib/store';
import { normalizeImportedElement } from '@/utils/export/normalize';
import { mermaidDiagramElements } from '@/lib/canvas/mermaid-diagram';

const data = parseChartData('Metric,Actual\nA,1\nB,2\nC,3')!;

describe('editable chart lifecycle', () => {
  beforeEach(() => {
    useCanvasStore.setState({
      readOnly: false,
      elements: [],
      elementsById: new Map(),
      selectedIds: new Set(),
      past: [],
      future: [],
      elementLocks: new Map(),
    });
  });

  function setup() {
    const state = useCanvasStore.getState();
    state.addElements(chartElements(data, 'bar'));
    const snapshot = findEditableChart(useCanvasStore.getState().elements, new Set(['chart-0']))!;
    expect(snapshot.definition.data).toEqual(data);
    return snapshot;
  }

  it('retains source through schema validation and native import, and makes closed radar polygons', () => {
    const elements = chartElements(data, 'radar', { title: 'Radar' });
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(elements[0]?.chart?.kind).toBe('radar');
    const normalized = elements.map(element => normalizeImportedElement(element, {})!);
    expect(findEditableChart(normalized, new Set(['chart-0']))?.definition.data).toEqual(data);
    const series = elements.find(
      element => element.type === 'line' && element.strokeColor === '#4263eb'
    )!;
    expect(series.points?.at(0)).toEqual(series.points?.at(-1));
    expect(
      chartElements({ labels: ['A'], series: [{ name: 'One', values: [1] }] }, 'radar')
    ).toEqual([]);
  });

  it('replaces the chart in one undoable operation while preserving its group and unrelated scene elements', () => {
    const snapshot = setup();
    const state = useCanvasStore.getState();
    state.addElement({
      id: 'unrelated',
      type: 'rectangle',
      x: 1000,
      y: 1000,
      width: 20,
      height: 20,
    });
    const past = useCanvasStore.getState().past.length;
    expect(
      replaceChart(snapshot, { kind: 'radar', data, options: { title: 'Updated' } })
    ).toBeNull();
    const next = useCanvasStore.getState();
    expect(next.past.length).toBe(past + 1);
    expect(next.elementsById.has('unrelated')).toBe(true);
    expect(findEditableChart(next.elements, next.selectedIds)?.definition.kind).toBe('radar');
    next.undo();
    expect(
      findEditableChart(useCanvasStore.getState().elements, new Set(['chart-0']))?.definition.kind
    ).toBe('bar');
    useCanvasStore.getState().redo();
    expect(
      useCanvasStore.getState().elements.some(element => element.chart?.kind === 'radar')
    ).toBe(true);
  });

  it('refuses stale edits, locks, and incomplete chart groups', () => {
    const snapshot = setup();
    const state = useCanvasStore.getState();
    state.setElementLock(snapshot.members[0]!.id, 'peer');
    expect(replaceChart(snapshot, { kind: 'line', data, options: {} })).toMatch(/Unlock/);
    state.releaseElementLock(snapshot.members[0]!.id);
    state.updateElement(snapshot.members[0]!.id, { x: 15 });
    expect(replaceChart(snapshot, { kind: 'line', data, options: {} })).toMatch(/changed/);
    expect(
      findEditableChart(useCanvasStore.getState().elements.slice(1), new Set(['chart-1']))
    ).toBeNull();
  });
});

describe('Mermaid class and ER imports', () => {
  it('preserves class members, relationship type and multiplicity with bound editable connectors', () => {
    const elements = mermaidDiagramElements(
      'classDiagram-v2\ndirection LR\nclass Animal {\n+String name\n+move()\n}\nAnimal <|-- Dog\nDog "1" *-- "*" Toy : owns'
    );
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(elements.filter(element => element.type === 'rectangle')).toHaveLength(3);
    expect(
      elements.some(element => element.type === 'text' && element.text?.includes('+move()'))
    ).toBe(true);
    const arrows = elements.filter((element): element is LinearElement => element.type === 'arrow');
    expect(arrows[0]?.arrowHeads?.start).toBe('triangle');
    expect(arrows[1]?.arrowHeads?.start).toBe('diamond');
    expect(arrows.every(arrow => arrow.startBinding && arrow.endBinding)).toBe(true);
    expect(
      elements.some(
        element => element.type === 'text' && element.text?.includes('1 · composition · owns · *')
      )
    ).toBe(true);
  });

  it('preserves ER attributes and explicit cardinalities on relationship labels', () => {
    const elements = mermaidDiagramElements(
      'erDiagram\nCUSTOMER ||--o{ ORDER : places\nCUSTOMER {\nint id PK\nstring name\n}\nORDER {\nint id PK\nint customer_id FK\n}'
    );
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(
      elements.some(element => element.type === 'text' && element.text?.includes('customer_id FK'))
    ).toBe(true);
    expect(
      elements.some(element => element.type === 'text' && element.text === '1 · places · 0..*')
    ).toBe(true);
    expect(() => mermaidDiagramElements('erDiagram\nCUSTOMER {\nint id')).toThrow(/Close/);
  });
});
