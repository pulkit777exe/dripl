import type {
  ArrowheadType,
  DriplElement,
  NormalizedBinding,
  Point,
  TextElement,
} from '@dripl/common';
import { repairBindings } from '@dripl/common/arrow-binding';
import { createArrowElement } from '@/utils/tools/arrow';
import { createTextElement } from '@/utils/tools/text';
import { recalculateBinding } from '@/utils/arrow-routing';
import { parseMermaidStyle, type MermaidStyle } from './mermaid-style';
import { getDefaultFontFamily } from '@/utils/fontPreferences';

export const MAX_MERMAID_LENGTH = 16_000;
const MAX_NODES = 60;
const MAX_EDGES = 100;
const MAX_LABEL_LENGTH = 100;
type Direction = 'TB' | 'TD' | 'BT' | 'LR' | 'RL';
type Shape = 'rectangle' | 'ellipse' | 'diamond';
type Node = {
  key: string;
  label: string;
  shape: Shape;
  rounded?: boolean;
  group?: string;
  style?: MermaidStyle;
  link?: string;
};
type Edge = {
  from: string;
  to: string;
  label?: string;
  arrow: boolean;
  start?: ArrowheadType;
  end?: ArrowheadType;
  style?: MermaidStyle;
};
type Subgraph = { key: string; label: string; direction?: Direction; style?: MermaidStyle };

function statements(source: string): string[] {
  const result: string[] = [];
  let start = 0;
  let quote = false;
  let pipes = false;
  let depth = 0;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === '"') quote = !quote;
    if (!quote) {
      if (char === '|' && depth === 0) pipes = !pipes;
      if (!pipes && '([{'.includes(char)) depth++;
      if (!pipes && ')]}'.includes(char)) depth--;
      if (!pipes && depth === 0 && (char === ';' || char === '\n')) {
        const value = source.slice(start, i).trim();
        if (value) result.push(value);
        start = i + 1;
      }
    }
    if (depth < 0) throw new Error('Unmatched shape delimiter.');
  }
  if (quote || pipes || depth !== 0) throw new Error('Unclosed flowchart label or shape.');
  const end = source.slice(start).trim();
  if (end) result.push(end);
  return result;
}

function labelValue(value: string): string {
  const text = value
    .trim()
    .replace(/^"([^"]*)"$/, '$1')
    .trim();
  if (!text || text.length > MAX_LABEL_LENGTH || /[\r\n]/.test(text)) {
    throw new Error(`Use labels between 1 and ${MAX_LABEL_LENGTH} characters on one line.`);
  }
  return text;
}

export function parseMermaidFlowchart(input: string) {
  if (input.length > MAX_MERMAID_LENGTH) throw new Error('This flowchart is too long.');
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  const source = lines
    .filter(line => !/^\s*%%/.test(line))
    .join('\n')
    .trim();
  const parts = statements(source);
  const header = /^(?:flowchart|graph)(?:\s+(TB|TD|BT|LR|RL))?$/.exec(parts.shift() ?? '');
  if (!header) throw new Error('Start with a flowchart or graph direction, such as flowchart TD.');
  const direction = (header[1] ?? 'TD') as Direction;
  const nodes = new Map<string, Node>();
  const edges: Edge[] = [];
  const groups = new Map<string, Subgraph>();
  let currentGroup: string | undefined;
  const classes = new Map<string, MermaidStyle>();
  const assignments = new Map<string, string[]>();
  const directStyles = new Map<string, MermaidStyle>();
  const edgeStyles = new Map<string, MermaidStyle>();
  const links = new Map<string, string>();
  function assign(key: string, className: string) {
    assignments.set(key, [...(assignments.get(key) ?? []), className]);
  }

  function readNode(value: string): { key: string; rest: string } {
    const match = /^([A-Za-z0-9_](?:[A-Za-z0-9_]|-(?=[A-Za-z0-9_])){0,63})/.exec(value.trimStart());
    if (!match) throw new Error('Expected a node ID.');
    const key = match[1]!;
    let rest = value.trimStart().slice(match[0].length);
    let node: Node = nodes.get(key) ?? { key, label: key, shape: 'rectangle' };
    const shape = rest.match(
      /^(?:\(\(("[^"]*"|[^()]+)\)\)|\[("[^"]*"|[^[\]]+)\]|\(("[^"]*"|[^()]+)\)|\{("[^"]*"|[^{}]+)\})/
    );
    if (shape) {
      const label = labelValue(shape[1] ?? shape[2] ?? shape[3] ?? shape[4]!);
      node = {
        ...node,
        key,
        label,
        shape: shape[1] ? 'ellipse' : shape[4] ? 'diamond' : 'rectangle',
        rounded: Boolean(shape[3]),
      };
      rest = rest.slice(shape[0].length);
    }
    if (!node.group && currentGroup) node.group = currentGroup;
    const classMatch = /^\s*:::([\w-]+)/.exec(rest);
    if (classMatch) {
      assign(key, classMatch[1]!);
      rest = rest.slice(classMatch[0].length);
    }
    nodes.set(key, node);
    if (nodes.size > MAX_NODES) throw new Error(`Use at most ${MAX_NODES} nodes.`);
    return { key, rest: rest.trimStart() };
  }

  for (const [index, part] of parts.entries()) {
    try {
      const subgraph = /^subgraph\s+([\w-]+)(?:\s*\[([^\]]+)\]|\s+(.+))?$/.exec(part);
      if (subgraph) {
        if (currentGroup) throw new Error('Nested subgraphs are not supported.');
        if (groups.has(subgraph[1]!) || groups.size >= 20)
          throw new Error('Use unique subgraph IDs and at most 20 subgraphs.');
        currentGroup = subgraph[1]!;
        groups.set(currentGroup, {
          key: currentGroup,
          label: labelValue(
            subgraph[2] ?? (subgraph[3] ? `${currentGroup} ${subgraph[3]}` : currentGroup)
          ),
        });
        continue;
      }
      if (part === 'end') {
        if (!currentGroup) throw new Error('Unexpected end.');
        currentGroup = undefined;
        continue;
      }
      const localDirection = /^direction\s+(TB|TD|BT|LR|RL)$/.exec(part);
      if (localDirection) {
        if (!currentGroup) throw new Error('Use direction inside a subgraph.');
        groups.get(currentGroup)!.direction = localDirection[1] as Direction;
        continue;
      }
      const classDef = /^classDef\s+([\w,-]+)\s+(.+)$/.exec(part);
      if (classDef) {
        const style = parseMermaidStyle(classDef[2]!);
        for (const name of classDef[1]!.split(','))
          classes.set(name, { ...classes.get(name), ...style });
        continue;
      }
      const assignment = /^class\s+([\w,-]+)\s+([\w-]+)$/.exec(part);
      if (assignment) {
        for (const key of assignment[1]!.split(',')) assign(key, assignment[2]!);
        continue;
      }
      const direct = /^style\s+([\w-]+)\s+(.+)$/.exec(part);
      if (direct) {
        directStyles.set(direct[1]!, {
          ...directStyles.get(direct[1]!),
          ...parseMermaidStyle(direct[2]!),
        });
        continue;
      }
      const linkStyle = /^linkStyle\s+(default|[\d,]+)\s+(.+)$/.exec(part);
      if (linkStyle) {
        const style = parseMermaidStyle(linkStyle[2]!);
        for (const key of linkStyle[1]!.split(','))
          edgeStyles.set(key, { ...edgeStyles.get(key), ...style });
        continue;
      }
      const click = /^click\s+([\w-]+)\s+(?:href\s+)?"([^"]+)"(?:\s+"[^"]*")?(?:\s+_blank)?$/.exec(
        part
      );
      if (click) {
        const url = new URL(click[2]!);
        if (!['http:', 'https:'].includes(url.protocol) || click[2]!.length > 2000)
          throw new Error('Only HTTP(S) click links are supported.');
        links.set(click[1]!, click[2]!);
        continue;
      }
      if (/^(?:subgraph|end|classDef|class|style|linkStyle|click|direction)\b/.test(part))
        throw new Error('Invalid or unsupported directive.');
      let current = readNode(part);
      while (current.rest) {
        const edge =
          /^(<-->|<--|-->|---|-.->|-.-|==>|===|o--o|x--x|--o|--x|o--|x--)\s*(?:\|([^|]*)\|\s*)?/.exec(
            current.rest
          );
        if (!edge)
          throw new Error(
            'Use a directed, undirected, dotted, or thick link, optionally with |label|.'
          );
        const operator = edge[1]!;
        const next = readNode(current.rest.slice(edge[0].length));
        edges.push({
          from: current.key,
          to: next.key,
          arrow: operator.endsWith('>'),
          ...(operator.startsWith('<')
            ? { start: 'triangle' as const }
            : operator.startsWith('o')
              ? { start: 'dot' as const }
              : operator.startsWith('x')
                ? { start: 'bar' as const }
                : {}),
          ...(operator.endsWith('o')
            ? { end: 'dot' as const }
            : operator.endsWith('x')
              ? { end: 'bar' as const }
              : {}),
          ...(operator.includes('.')
            ? { style: { strokeStyle: 'dashed' as const } }
            : operator.startsWith('=')
              ? { style: { strokeWidth: 4 } }
              : {}),
          label: edge[2] === undefined ? undefined : labelValue(edge[2]),
        });
        if (edges.length > MAX_EDGES) throw new Error(`Use at most ${MAX_EDGES} links.`);
        current = next;
      }
    } catch (error) {
      throw new Error(
        `Statement ${index + 1}: ${error instanceof Error ? error.message : 'Invalid flowchart.'}`
      );
    }
  }
  if (currentGroup) throw new Error('Close the subgraph with end.');
  if (!nodes.size) throw new Error('Add at least one node.');
  for (const key of [...assignments.keys(), ...directStyles.keys(), ...links.keys()]) {
    if (!nodes.has(key) && !groups.has(key)) throw new Error(`Unknown styled node: ${key}`);
  }
  for (const [key, node] of nodes) {
    let style = { ...classes.get('default') };
    for (const name of assignments.get(key) ?? []) {
      if (!classes.has(name)) throw new Error(`Unknown class: ${name}`);
      style = { ...style, ...classes.get(name) };
    }
    style = { ...style, ...directStyles.get(key) };
    if (Object.keys(style).length) node.style = style;
    if (links.has(key)) node.link = links.get(key);
  }
  for (const [key, group] of groups) {
    if (![...nodes.values()].some(node => node.group === key))
      throw new Error(`Subgraph ${key} has no nodes.`);
    if (links.has(key) || assignments.has(key))
      throw new Error('Subgraphs support direct border styling only.');
    group.style = directStyles.get(key);
    if (group.style?.fill || group.style?.color || group.style?.strokeStyle)
      throw new Error('Subgraphs support stroke, stroke-width and opacity styling.');
  }
  for (const style of edgeStyles.values())
    if (style.fill) throw new Error('Link styling does not support fill.');
  for (const key of edgeStyles.keys()) {
    if (key !== 'default' && (Number(key) >= edges.length || Number(key) < 0))
      throw new Error(`Unknown link index: ${key}`);
  }
  edges.forEach((edge, index) => {
    const style = { ...edge.style, ...edgeStyles.get('default'), ...edgeStyles.get(String(index)) };
    if (Object.keys(style).length) edge.style = style;
  });
  return { direction, nodes: [...nodes.values()], edges, groups: [...groups.values()] };
}

function ranks(nodes: Node[], edges: Edge[]): Map<string, number> {
  const result = new Map<string, number>();
  const incoming = new Map(nodes.map(node => [node.key, 0]));
  const adjacent = new Map(nodes.map(node => [node.key, [] as string[]]));
  for (const { from, to } of edges) {
    if (from === to) continue;
    incoming.set(to, incoming.get(to)! + 1);
    adjacent.get(from)!.push(to);
  }
  const queue = nodes.filter(node => incoming.get(node.key) === 0).map(node => node.key);
  // When a cycle has no remaining zero-indegree node, open the cycle at the
  // first unplaced node and retain the back edge in the imported drawing.
  while (result.size < nodes.length) {
    const key = queue.shift() ?? nodes.find(node => !result.has(node.key))!.key;
    if (result.has(key)) continue;
    const rank =
      result.size === 0
        ? 0
        : Math.max(
            0,
            ...edges
              .filter(edge => edge.to === key && result.has(edge.from))
              .map(edge => result.get(edge.from)! + 1)
          );
    result.set(key, rank);
    for (const target of adjacent.get(key)!) {
      incoming.set(target, incoming.get(target)! - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  return result;
}

function binding(shape: DriplElement, focus: number): NormalizedBinding {
  return { elementId: shape.id, fixedPoint: { x: focus, y: 0.5 }, mode: 'orbit' };
}

function center(shape: DriplElement): Point {
  return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
}

function linkFocus(from: DriplElement, to: DriplElement) {
  const a = center(from);
  const b = center(to);
  if (Math.abs(b.x - a.x) > Math.abs(b.y - a.y)) return b.x > a.x ? [0.375, 0.875] : [0.875, 0.375];
  return b.y > a.y ? [0.625, 0.125] : [0.125, 0.625];
}

export function mermaidFlowchartElements(
  source: string,
  origin: Point = { x: 0, y: 0 }
): DriplElement[] {
  const { direction, nodes, edges, groups } = parseMermaidFlowchart(source);
  const width = 260;
  const height = 156;
  const fontSize = 18;
  const ink = '#352f28';
  const frames: DriplElement[] = [];
  const frameIds = new Map<string, string>();
  const positions = new Map<string, Point>();
  const blocks: {
    key: string;
    width: number;
    height: number;
    nodes: Node[];
    positions: Map<string, Point>;
    group?: Subgraph;
  }[] = [];
  function layout(items: Node[], links: Edge[], orientation: Direction) {
    const rankByKey = ranks(items, links);
    const lanes = new Map<number, number>();
    const horizontal = orientation === 'LR' || orientation === 'RL';
    const sign = orientation === 'RL' || orientation === 'BT' ? -1 : 1;
    const raw = new Map<string, Point>();
    for (const item of items) {
      const rank = rankByKey.get(item.key)!;
      const lane = lanes.get(rank) ?? 0;
      lanes.set(rank, lane + 1);
      raw.set(item.key, {
        x: horizontal ? sign * rank * (width + 100) : lane * (width + 80),
        y: horizontal ? lane * (height + 80) : sign * rank * (height + 100),
      });
    }
    const minX = Math.min(...[...raw.values()].map(point => point.x));
    const minY = Math.min(...[...raw.values()].map(point => point.y));
    for (const [key, point] of raw) raw.set(key, { x: point.x - minX, y: point.y - minY });
    return raw;
  }
  for (const group of groups) {
    const members = nodes.filter(node => node.group === group.key);
    const ids = new Set(members.map(node => node.key));
    const local = layout(
      members,
      edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)),
      group.direction ?? direction
    );
    blocks.push({
      key: `group:${group.key}`,
      width: Math.max(...[...local.values()].map(point => point.x)) + width + 120,
      height: Math.max(...[...local.values()].map(point => point.y)) + height + 120,
      nodes: members,
      positions: local,
      group,
    });
  }
  for (const node of nodes.filter(node => !node.group))
    blocks.push({
      key: node.key,
      width,
      height,
      nodes: [node],
      positions: new Map([[node.key, { x: 0, y: 0 }]]),
    });
  const blockFor = new Map(
    blocks.flatMap(block => block.nodes.map(node => [node.key, block.key] as const))
  );
  const blockRanks = ranks(
    blocks.map(block => ({ key: block.key, label: block.key, shape: 'rectangle' })),
    edges
      .map(edge => ({
        ...edge,
        from: blockFor.get(edge.from)!,
        to: blockFor.get(edge.to)!,
      }))
      .filter(edge => edge.from !== edge.to)
  );
  const horizontal = direction === 'LR' || direction === 'RL';
  const sign = direction === 'RL' || direction === 'BT' ? -1 : 1;
  const stride = new Map<number, number>();
  const laneOffset = new Map<number, number>();
  for (const block of blocks) {
    const rank = blockRanks.get(block.key)!;
    stride.set(rank, Math.max(stride.get(rank) ?? 0, horizontal ? block.width : block.height));
  }
  const primaryOffsets = new Map<number, number>();
  let offset = 0;
  for (const rank of [...stride.keys()].sort((a, b) => a - b)) {
    primaryOffsets.set(rank, offset);
    offset += stride.get(rank)! + 100;
  }
  for (const block of blocks) {
    const rank = blockRanks.get(block.key)!;
    const secondary = laneOffset.get(rank) ?? 0;
    laneOffset.set(rank, secondary + (horizontal ? block.height : block.width) + 80);
    const primary =
      sign === 1
        ? primaryOffsets.get(rank)!
        : -primaryOffsets.get(rank)! - (horizontal ? block.width : block.height);
    const x = origin.x + (horizontal ? primary : secondary);
    const y = origin.y + (horizontal ? secondary : primary);
    if (block.group) {
      const id = crypto.randomUUID();
      frameIds.set(block.group.key, id);
      frames.push({
        id,
        type: 'frame',
        title: block.group.label,
        x,
        y,
        width: block.width,
        height: block.height,
        strokeColor: block.group.style?.stroke ?? '#868e96',
        strokeWidth: block.group.style?.strokeWidth ?? 2,
        strokeStyle: block.group.style?.strokeStyle,
        opacity: block.group.style?.opacity ?? 1,
        padding: 60,
      });
    }
    for (const node of block.nodes) {
      const local = block.positions.get(node.key)!;
      positions.set(node.key, {
        x: x + local.x + (block.group ? 60 : 0),
        y: y + local.y + (block.group ? 60 : 0),
      });
    }
  }
  const shapes = new Map<string, DriplElement>();
  const elements: DriplElement[] = [];
  for (const node of nodes) {
    const id = crypto.randomUUID();
    const { x, y } = positions.get(node.key)!;
    const frameId = node.group ? frameIds.get(node.group) : undefined;
    const labelId = crypto.randomUUID();
    const shape: DriplElement = {
      id,
      type: node.shape,
      x,
      y,
      width,
      height,
      strokeColor: node.style?.stroke ?? ink,
      backgroundColor: node.style?.fill ?? '#f7f2e9',
      opacity: node.style?.opacity ?? 1,
      strokeWidth: node.style?.strokeWidth ?? 2,
      strokeStyle: node.style?.strokeStyle,
      frameId,
      link: node.link,
      roughness: 1,
      fillStyle: 'solid',
      ...(node.rounded ? { roundness: 14 } : {}),
      boundElements: [{ id: labelId, type: 'text' }],
    };
    const lines = node.label.match(/.{1,20}(?:\s|$)|.{1,20}/gu) ?? [node.label];
    const label: TextElement = {
      ...createTextElement(
        {
          position: { x: x + 30, y },
          text: lines.map(line => line.trim()).join('\n'),
          fontSize,
          fontFamily: getDefaultFontFamily(),
        },
        { id: labelId, strokeColor: node.style?.color ?? ink, opacity: node.style?.opacity ?? 1 }
      ),
      originalText: node.label,
      width: width - 60,
      height,
      textAlign: 'center',
      verticalAlign: 'middle',
      containerId: id,
      frameId,
    };
    shapes.set(node.key, shape);
    elements.push(shape, label);
  }
  const links: DriplElement[] = [];
  for (const edge of edges) {
    const from = shapes.get(edge.from)!;
    const to = shapes.get(edge.to)!;
    const loop = from.id === to.id;
    const [startFocus, endFocus] = loop ? [0.375, 0.125] : linkFocus(from, to);
    const start = recalculateBinding({ elementId: from.id, focus: startFocus! }, from);
    const end = recalculateBinding({ elementId: to.id, focus: endFocus! }, to);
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
      { points, isComplete: true, isDragging: false, currentPoint: null, label: edge.label },
      {
        id: crypto.randomUUID(),
        strokeColor: edge.style?.stroke ?? ink,
        opacity: edge.style?.opacity ?? 1,
        strokeWidth: edge.style?.strokeWidth ?? 2,
        strokeStyle: edge.style?.strokeStyle,
        roughness: 1,
      },
      { startBinding: binding(from, startFocus!), endBinding: binding(to, endFocus!) }
    );
    const frameId = from.frameId && from.frameId === to.frameId ? from.frameId : undefined;
    links.push({
      ...arrow,
      frameId,
      arrowHeads: {
        start: edge.start ?? 'none',
        end: edge.end ?? (edge.arrow ? 'triangle' : 'none'),
      },
    });
    if (label)
      links.push({
        ...label,
        strokeColor: edge.style?.color ?? ink,
        frameId,
        textAlign: 'center',
        width: Math.max(60, (edge.label?.length ?? 0) * 8),
      });
  }
  return repairBindings([...frames, ...links, ...elements]);
}
