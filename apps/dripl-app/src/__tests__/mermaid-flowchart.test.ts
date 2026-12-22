import { describe, expect, it } from 'vitest';
import { DriplElementSchema, type LinearElement } from '@dripl/common';
import { mermaidFlowchartElements, parseMermaidFlowchart } from '@/lib/canvas/mermaid-flowchart';

describe('Mermaid flowchart import', () => {
  it('parses compact syntax, semicolons, node updates, chains and labelled links', () => {
    const parsed = parseMermaidFlowchart(
      'graph LR; A-->B{Ready?} -->|Yes| C((Done)); A[Start]; B---D(Wait)'
    );
    expect(parsed.direction).toBe('LR');
    expect(parsed.nodes).toEqual([
      { key: 'A', label: 'Start', shape: 'rectangle', rounded: false },
      { key: 'B', label: 'Ready?', shape: 'diamond', rounded: false },
      { key: 'C', label: 'Done', shape: 'ellipse', rounded: false },
      { key: 'D', label: 'Wait', shape: 'rectangle', rounded: true },
    ]);
    expect(parsed.edges).toMatchObject([
      { from: 'A', to: 'B', arrow: true },
      { from: 'B', to: 'C', label: 'Yes' },
      { from: 'B', to: 'D', arrow: false },
    ]);
  });

  it('creates native schema-valid editable nodes, labels and bound connectors with unique IDs', () => {
    const input =
      'flowchart TD\nA[Start] --> B{Ready?}\nB -->|No| A\nB -->|Yes| C((Done))\nC --> C';
    const elements = mermaidFlowchartElements(input);
    expect(elements.every(element => DriplElementSchema.safeParse(element).success)).toBe(true);
    expect(new Set(elements.map(element => element.id)).size).toBe(elements.length);
    const links = elements.filter((element): element is LinearElement => element.type === 'arrow');
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(
        elements.find(element => element.id === link.startBinding?.elementId)?.boundElements
      ).toContainEqual({ id: link.id, type: 'arrow' });
      expect(
        elements.find(element => element.id === link.endBinding?.elementId)?.boundElements
      ).toContainEqual({ id: link.id, type: 'arrow' });
    }
    expect(elements.filter(element => element.type === 'text' && element.containerId)).toHaveLength(
      5
    );
    const second = mermaidFlowchartElements(input);
    expect(second.every(element => !elements.some(previous => previous.id === element.id))).toBe(
      true
    );
  });

  it.each(['LR', 'RL', 'TD', 'TB', 'BT'])('lays out nodes in direction %s', direction => {
    const elements = mermaidFlowchartElements(`flowchart ${direction}\nA --> B`);
    const [a, b] = elements.filter(element => element.type === 'rectangle');
    if (direction === 'LR') expect(b!.x).toBeGreaterThan(a!.x);
    else if (direction === 'RL') expect(b!.x).toBeLessThan(a!.x);
    else if (direction === 'BT') expect(b!.y).toBeLessThan(a!.y);
    else expect(b!.y).toBeGreaterThan(a!.y);
  });

  it.each([
    'sequenceDiagram\nA->>B: hello',
    'flowchart TD\nsubgraph test',
    'flowchart TD\nA -->',
    'flowchart TD\nA[Unclosed',
  ])('rejects unsupported or malformed source %s', input => {
    expect(() => parseMermaidFlowchart(input)).toThrow();
  });

  it('bounds imported nodes and labels', () => {
    expect(() =>
      parseMermaidFlowchart(
        `flowchart TD\n${Array.from({ length: 61 }, (_, i) => `N${i}`).join('\n')}`
      )
    ).toThrow(/at most 60 nodes/);
    expect(() => parseMermaidFlowchart(`flowchart TD\nA[${'x'.repeat(101)}]`)).toThrow(
      /labels between/
    );
  });
});
