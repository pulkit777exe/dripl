import type { ArrowheadType, DriplElement, NormalizedBinding, Point } from '@dripl/common';
import { repairBindings } from '@dripl/common/arrow-binding';
import { recalculateBinding } from '@/utils/arrow-routing';
import { createArrowElement } from '@/utils/tools/arrow';
import { createTextElement } from '@/utils/tools/text';

type ModelKind = 'class' | 'er';
interface Node {
  name: string;
  members: string[];
}
interface Relation {
  from: string;
  to: string;
  label: string;
  start: ArrowheadType;
  end: ArrowheadType;
  dashed: boolean;
}

const CLASS_LINKS: Record<string, { start: ArrowheadType; end: ArrowheadType; label: string }> = {
  '<|--': { start: 'triangle', end: 'none', label: 'inherits' },
  '--|>': { start: 'none', end: 'triangle', label: 'inherits' },
  '<|..': { start: 'triangle', end: 'none', label: 'implements' },
  '..|>': { start: 'none', end: 'triangle', label: 'implements' },
  '*--': { start: 'diamond', end: 'none', label: 'composition' },
  '--*': { start: 'none', end: 'diamond', label: 'composition' },
  'o--': { start: 'diamond', end: 'none', label: 'aggregation' },
  '--o': { start: 'none', end: 'diamond', label: 'aggregation' },
  '-->': { start: 'none', end: 'triangle', label: '' },
  '<--': { start: 'triangle', end: 'none', label: '' },
  '..>': { start: 'none', end: 'triangle', label: 'dependency' },
  '<..': { start: 'triangle', end: 'none', label: 'dependency' },
  '--': { start: 'none', end: 'none', label: '' },
  '..': { start: 'none', end: 'none', label: '' },
};
const CARDINALITY: Record<string, string> = {
  '||': '1',
  '|o': '0..1',
  'o|': '0..1',
  '}|': '1..*',
  '|{': '1..*',
  '}o': '0..*',
  'o{': '0..*',
};
const NAME = '[A-Za-z_][\\w-]{0,63}';
const quoted = '(?:"([^"]{1,30})"\\s*)?';
const classRelation = new RegExp(
  `^(${NAME})\\s*${quoted}(<\\|--|--\\|>|<\\|\\.\\.|\\.\\.\\|>|\\*--|--\\*|o--|--o|-->|<--|\\.\\.>|<\\.\\.|--|\\.\\.)\\s*${quoted}(${NAME})(?:\\s*:\\s*(.+))?$`
);
const erRelation = new RegExp(
  `^(${NAME})\\s*(\\|\\||\\|o|o\\||}\\||}o)(--|\\.\\.)(\\|\\||\\|o|o\\||\\|\\{|o\\{)\\s*(${NAME})\\s*:\\s*(.+)$`
);

function parseModel(lines: string[], kind: ModelKind) {
  const nodes = new Map<string, Node>();
  const relations: Relation[] = [];
  let open: Node | undefined;
  let direction = 'TD';
  function node(name: string): Node {
    const value = nodes.get(name) ?? { name, members: [] };
    nodes.set(name, value);
    if (nodes.size > 40) throw new Error('Use at most 40 classes or entities.');
    return value;
  }
  function member(target: Node, value: string) {
    if (value.includes('{') || value.includes('}'))
      throw new Error('Use one member per line and close the block on its own line.');
    if (value.length > 100 || target.members.length >= 24)
      throw new Error('Use at most 24 members per node, each up to 100 characters.');
    if (kind === 'er' && !/^\S+\s+\S+/.test(value))
      throw new Error('ER attributes require a type and name.');
    target.members.push(value);
  }
  for (const [index, line] of lines.entries()) {
    try {
      if (open) {
        if (line === '}') open = undefined;
        else member(open, line);
        continue;
      }
      const orientation = /^direction\s+(LR|RL|TB|TD|BT)$/.exec(line);
      if (orientation) {
        direction = orientation[1]!;
        continue;
      }
      const declaration = new RegExp(
        kind === 'class' ? `^class\\s+(${NAME})\\s*(\\{)?$` : `^(${NAME})\\s*(\\{)?$`
      ).exec(line);
      if (declaration) {
        const target = node(declaration[1]!);
        if (declaration[2]) open = target;
        continue;
      }
      if (kind === 'class') {
        const relation = classRelation.exec(line);
        if (relation) {
          const [, from, left, operator, right, to, label] = relation;
          const style = CLASS_LINKS[operator!]!;
          node(from!);
          node(to!);
          relations.push({
            from: from!,
            to: to!,
            start: style.start,
            end: style.end,
            dashed: operator!.includes('..'),
            label: [left, style.label, label, right].filter(Boolean).join(' · '),
          });
        } else {
          const inline = new RegExp(`^(${NAME})\\s*:\\s*(.+)$`).exec(line);
          if (!inline) throw new Error('Expected a class, member, or relationship.');
          member(node(inline[1]!), inline[2]!);
        }
      } else {
        const relation = erRelation.exec(line);
        if (!relation)
          throw new Error('Expected an entity, attributes, or cardinality relationship.');
        const [, from, left, operator, right, to, label] = relation;
        node(from!);
        node(to!);
        relations.push({
          from: from!,
          to: to!,
          start: 'none',
          end: 'none',
          dashed: operator === '..',
          label: [
            CARDINALITY[left!],
            label!.replace(/^"([^"]*)"$/, '$1'),
            CARDINALITY[right!],
          ].join(' · '),
        });
      }
      if (relations.length > 80 || (relations.at(-1)?.label.length ?? 0) > 140)
        throw new Error('Use up to 80 relationships with short labels.');
    } catch (reason) {
      throw new Error(
        `Statement ${index + 1}: ${reason instanceof Error ? reason.message : 'Invalid model.'}`
      );
    }
  }
  if (open) throw new Error(`Close the member block for ${open.name}.`);
  if (!nodes.size) throw new Error('Add at least one class or entity.');
  return { nodes: [...nodes.values()], relations, direction };
}

const ink = '#352f28';
const base = () => ({
  id: crypto.randomUUID(),
  strokeColor: ink,
  opacity: 1,
  strokeWidth: 2,
  roughness: 1,
});
function center(element: DriplElement): Point {
  return { x: element.x + element.width / 2, y: element.y + element.height / 2 };
}
function focus(from: DriplElement, to: DriplElement): number {
  const a = center(from),
    b = center(to);
  return Math.abs(a.x - b.x) > Math.abs(a.y - b.y)
    ? b.x > a.x
      ? 0.375
      : 0.875
    : b.y > a.y
      ? 0.625
      : 0.125;
}
function binding(element: DriplElement, value: number): NormalizedBinding {
  return { elementId: element.id, fixedPoint: { x: value, y: 0.5 }, mode: 'orbit' };
}

export function mermaidModelElements(lines: string[], kind: ModelKind): DriplElement[] {
  const { nodes, relations, direction } = parseModel(lines, kind);
  const shapes = new Map<string, DriplElement>();
  const elements: DriplElement[] = [];
  const fontSize = 16;
  const width = Math.max(
    260,
    ...nodes.flatMap(node => [node.name, ...node.members]).map(text => text.length * 9 + 40)
  );
  const height = Math.max(76, ...nodes.map(node => (node.members.length + 2) * 24 + 36));
  const horizontal = direction === 'LR' || direction === 'RL';
  const sign = direction === 'RL' || direction === 'BT' ? -1 : 1;
  // Rank connected models in their declared direction, retaining cycles as back edges.
  const ranks = new Map<string, number>();
  const lanes = new Map<number, number>();
  const incoming = new Map(nodes.map(node => [node.name, 0]));
  for (const relation of relations) {
    if (relation.from !== relation.to) incoming.set(relation.to, incoming.get(relation.to)! + 1);
  }
  const queue = nodes.filter(node => incoming.get(node.name) === 0).map(node => node.name);
  while (ranks.size < nodes.length) {
    const name = queue.shift() ?? nodes.find(node => !ranks.has(node.name))!.name;
    if (ranks.has(name)) continue;
    ranks.set(
      name,
      Math.max(
        0,
        ...relations
          .filter(relation => relation.to === name && ranks.has(relation.from))
          .map(relation => ranks.get(relation.from)! + 1)
      )
    );
    for (const relation of relations) {
      if (relation.from !== name || relation.to === name) continue;
      incoming.set(relation.to, incoming.get(relation.to)! - 1);
      if (incoming.get(relation.to) === 0) queue.push(relation.to);
    }
  }

  for (const node of nodes) {
    const rank = ranks.get(node.name)!;
    const lane = lanes.get(rank) ?? 0;
    lanes.set(rank, lane + 1);
    const x = (horizontal ? sign * rank : lane) * (width + 180);
    const y = (horizontal ? lane : sign * rank) * (height + 140);
    const text = [
      node.name,
      ...(node.members.length ? ['────────────', ...node.members] : []),
    ].join('\n');
    const label = createTextElement(
      { position: { x: x + 14, y: y + 12 }, text, fontSize, fontFamily: 'monospace' },
      base()
    );
    const shape: DriplElement = {
      ...base(),
      type: 'rectangle',
      x,
      y,
      width,
      height: Math.max(76, (node.members.length + 2) * 24 + 36),
      backgroundColor: '#f7f2e9',
      fillStyle: 'solid',
      boundElements: [{ id: label.id, type: 'text' }],
    };
    shapes.set(node.name, shape);
    elements.push(shape, {
      ...label,
      containerId: shape.id,
      width: width - 28,
      height: shape.height - 24,
      textAlign: 'left',
      verticalAlign: 'top',
    });
  }
  const connectors: DriplElement[] = [];
  for (const relation of relations) {
    const from = shapes.get(relation.from)!;
    const to = shapes.get(relation.to)!;
    const loop = from.id === to.id;
    const startFocus = loop ? 0.375 : focus(from, to);
    const endFocus = loop ? 0.125 : focus(to, from);
    const start = recalculateBinding({ elementId: from.id, focus: startFocus }, from);
    const end = recalculateBinding({ elementId: to.id, focus: endFocus }, to);
    const points = loop
      ? [
          start,
          { x: start.x + 45, y: start.y },
          { x: start.x + 45, y: end.y - 45 },
          { x: end.x, y: end.y - 45 },
          end,
        ]
      : [start, end];
    const { arrow, label } = createArrowElement(
      { points, isComplete: true, isDragging: false, currentPoint: null, label: relation.label },
      base(),
      {
        startBinding: binding(from, startFocus),
        endBinding: binding(to, endFocus),
      }
    );
    connectors.push({
      ...arrow,
      arrowHeads: { start: relation.start, end: relation.end },
      strokeStyle: relation.dashed ? 'dashed' : 'solid',
    });
    if (label)
      connectors.push({
        ...label,
        strokeColor: ink,
        width: Math.max(80, relation.label.length * 9),
        textAlign: 'center',
      });
  }
  return repairBindings([...connectors, ...elements]);
}
