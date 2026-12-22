import { beforeEach, describe, expect, it } from 'vitest';
import { DriplElementSchema, type LinearElement } from '@dripl/common';
import { mermaidDiagramElements } from '@/lib/canvas/mermaid-diagram';
import { parseMermaidFlowchart } from '@/lib/canvas/mermaid-flowchart';
import { connectedComponent, createConnectedNode } from '@/lib/canvas/flowchart-actions';
import { useCanvasStore } from '@/lib/store';

describe('advanced Mermaid conversion', () => {
  it('creates native framed subgraphs with local directions and cross-frame connectors', () => {
    const elements = mermaidDiagramElements(
      'flowchart LR\nsubgraph work[Workspace]\ndirection TB\nA[Draft] --> B[Review]\nend\nB -.-> C[Publish]'
    );
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    const frame = elements.find(element => element.type === 'frame')!;
    expect(frame.title).toBe('Workspace');
    const nodes = elements.filter(element => element.type === 'rectangle');
    expect(nodes[0]?.frameId).toBe(frame.id);
    expect(nodes[1]!.y).toBeGreaterThan(nodes[0]!.y);
    expect(nodes[2]!.x).toBeGreaterThan(frame.x + frame.width);
    const arrows = elements.filter(element => element.type === 'arrow');
    expect(arrows[0]?.frameId).toBe(frame.id);
    expect(arrows[1]?.frameId).toBeUndefined();
    expect(arrows[1]?.strokeStyle).toBe('dashed');
  });

  it('resolves style precedence, directional/endpoint variants, and safe click links', () => {
    const elements = mermaidDiagramElements(
      'flowchart TD\nA[Start]:::good <--> B\nB ==> C\nC o--o D\nclassDef default stroke:#222\nclassDef good fill:#abc,stroke:#456,stroke-width:3px\nstyle A stroke:#123\nlinkStyle 1 stroke:#087f5b\nclick A href "https://example.com"'
    );
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    const a = elements.find(element => element.type === 'rectangle' && element.link)!;
    expect(a).toMatchObject({
      strokeColor: '#123',
      backgroundColor: '#abc',
      strokeWidth: 3,
      link: 'https://example.com',
    });
    const arrows = elements.filter(element => element.type === 'arrow') as LinearElement[];
    expect(arrows[0]?.arrowHeads).toEqual({ start: 'triangle', end: 'triangle' });
    expect(arrows[1]).toMatchObject({ strokeColor: '#087f5b', strokeWidth: 4 });
    expect(arrows[2]?.arrowHeads).toEqual({ start: 'dot', end: 'dot' });
    expect(() => parseMermaidFlowchart('flowchart TD\nA\nclick A "javascript:alert(1)"')).toThrow();
    expect(() =>
      parseMermaidFlowchart('flowchart TD\nA\nstyle A fill:url(https://example.com)')
    ).toThrow();
  });

  it('applies a bounded init curve directive and front matter title', () => {
    const elements = mermaidDiagramElements(
      '---\ntitle: Request pipeline\n---\n%%{init: {"flowchart":{"curve":"step"}}}%%\nflowchart LR\nA --> B'
    );
    expect(
      elements.some(element => element.type === 'text' && element.text === 'Request pipeline')
    ).toBe(true);
    expect(elements.find(element => element.type === 'arrow')).toMatchObject({
      arrowStyle: 'elbow',
    });
    expect(() =>
      mermaidDiagramElements('%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\nA')
    ).toThrow();
  });

  it('converts notes, nested sequence fragments, activation and numbered messages', () => {
    const elements = mermaidDiagramElements(
      'sequenceDiagram\nautonumber\nA->>+B: Ask\nalt Authorized\nloop Retry\nNote over A,B: Check\nend\nelse Denied\nB-->>A: Reject\nend\nB-->>-A: Done'
    );
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(elements.filter(element => element.type === 'arrow')).toHaveLength(3);
    expect(elements.some(element => element.type === 'text' && element.text === '1. Ask')).toBe(
      true
    );
    expect(elements.some(element => element.type === 'text' && element.text === 'Check')).toBe(
      true
    );
    expect(() => mermaidDiagramElements('sequenceDiagram\nA->>B: Ask\nalt yes')).toThrow(/Close/);
  });

  it('supports state aliases, descriptions, choice and noncolliding entry/exit nodes', () => {
    const elements = mermaidDiagramElements(
      'stateDiagram-v2\ndirection LR\nstate "Waiting for input" as Start\nstate Check <<choice>>\n[*] --> Start\nStart --> Check\nCheck --> [*]'
    );
    expect(elements.filter(element => element.type === 'ellipse')).toHaveLength(2);
    expect(elements.filter(element => element.type === 'diamond')).toHaveLength(1);
    expect(
      elements.some(
        element => element.type === 'text' && element.originalText === 'Waiting for input'
      )
    ).toBe(true);
  });
});

describe('connected flowchart creation', () => {
  beforeEach(() =>
    useCanvasStore.setState({
      readOnly: false,
      elements: [],
      elementsById: new Map(),
      past: [],
      future: [],
      selectedIds: new Set(),
      elementLocks: new Map(),
    })
  );

  it('creates a bound styled node and label in one undo step, avoiding obstacles', () => {
    const state = useCanvasStore.getState();
    state.addElements([
      {
        id: 'source',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 80,
        strokeColor: '#123456',
      },
      { id: 'obstacle', type: 'rectangle', x: 200, y: 0, width: 100, height: 80 },
    ]);
    const prior = useCanvasStore.getState().past.length;
    expect(createConnectedNode('source', 'arrowright')).toBe(true);
    const next = useCanvasStore.getState();
    expect(next.past.length).toBe(prior + 1);
    const arrow = next.elements.find(element => element.type === 'arrow') as LinearElement;
    const node = next.elementsById.get(arrow.endBinding!.elementId)!;
    expect(arrow.startBinding?.elementId).toBe('source');
    expect(node.x).toBeGreaterThan(300);
    expect(node.strokeColor).toBe('#123456');
    expect(connectedComponent(next.elements, 'source')).toContain(node.id);
    expect(connectedComponent(next.elements, 'source')).not.toContain('obstacle');
    next.undo();
    expect(useCanvasStore.getState().elements).toHaveLength(2);
  });
  it('rejects peer locked and read-only nodes', () => {
    const state = useCanvasStore.getState();
    state.addElement({ id: 'source', type: 'ellipse', x: 0, y: 0, width: 100, height: 80 });
    state.setElementLock('source', 'peer');
    expect(createConnectedNode('source', 'arrowright')).toBe(false);
    state.releaseElementLock('source');
    useCanvasStore.setState({ readOnly: true });
    expect(createConnectedNode('source', 'arrowright')).toBe(false);
  });
});
