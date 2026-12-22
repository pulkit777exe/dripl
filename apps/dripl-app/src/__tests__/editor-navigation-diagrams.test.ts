import { describe, expect, it } from 'vitest';
import { DriplElementSchema } from '@dripl/common';
import { chartElements, parseChartData } from '@/lib/canvas/chart-data';
import { connectedElementInDirection, internalElementId } from '@/lib/canvas/link';
import { mermaidDiagramElements } from '@/lib/canvas/mermaid-diagram';

describe('editor navigation and chart imports', () => {
  it('recognizes only well-formed local element references', () => {
    expect(internalElementId('#element=hello%20world')).toBe('hello world');
    expect(internalElementId('#element=%')).toBeNull();
    expect(internalElementId('https://example.com/#element=id')).toBeNull();
  });

  it('chooses connected nodes in the requested direction', () => {
    const scene = mermaidDiagramElements('flowchart LR\nA --> B\nB --> C');
    const [a, b] = scene.filter(item => item.type === 'rectangle');
    expect(connectedElementInDirection(scene, a!, 'arrowright')).toBe(b!.id);
    expect(connectedElementInDirection(scene, a!, 'arrowleft')).toBeNull();
  });

  it('supports titles, color rotation, hidden values and semicolon input', () => {
    const data = parseChartData('Category;Sales\nA;5\nB;9')!;
    expect(data.labels).toEqual(['A', 'B']);
    const elements = chartElements(data, 'bar', {
      title: 'Revenue',
      showValues: false,
      palette: 1,
    });
    expect(elements.some(element => element.type === 'text' && element.text === 'Revenue')).toBe(
      true
    );
    expect(
      elements
        .filter(element => element.type === 'rectangle')
        .every(element => element.strokeColor === '#e8590c')
    ).toBe(true);
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
  });

  it('converts sequence diagrams with aliases, return messages and self calls', () => {
    const elements = mermaidDiagramElements(
      'sequenceDiagram\nparticipant A as Client\nparticipant B as Server\nA->>B: Fetch\nB-->>A: Reply\nB->>B: Check'
    );
    expect(elements.filter(element => element.type === 'arrow')).toHaveLength(3);
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
  });

  it('converts simple state diagrams and rejects unsupported sequence syntax', () => {
    const elements = mermaidDiagramElements(
      'stateDiagram-v2\n[*] --> Idle\nIdle --> Ready: begin\nReady --> [*]'
    );
    expect(elements.filter(element => element.type === 'arrow')).toHaveLength(3);
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(() => mermaidDiagramElements('sequenceDiagram\nloop invalid')).toThrow();
  });
});
