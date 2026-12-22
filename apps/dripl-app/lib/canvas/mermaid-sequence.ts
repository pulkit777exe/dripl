import type { DriplElement, Point } from '@dripl/common';
import { createArrowElement } from '@/utils/tools/arrow';
import { createTextElement } from '@/utils/tools/text';

type Row =
  | { kind: 'message'; from: string; to: string; text: string; dashed: boolean; arrow: boolean }
  | {
      kind: 'note';
      from: string;
      to: string;
      placement: 'left of' | 'right of' | 'over';
      text: string;
    }
  | { kind: 'fragment'; text: string; divider: boolean };
type Fragment = { kind: string; text: string; row: number; end?: number; depth: number };
type Activation = { participant: string; begin: number; end?: number; depth: number };

export function sequenceElements(lines: string[]): DriplElement[] {
  const participants = new Map<string, string>();
  const rows: Row[] = [];
  const fragments: Fragment[] = [];
  const stack: Fragment[] = [];
  const activations: Activation[] = [];
  const active = new Map<string, Activation[]>();
  let autonumber = false;
  let sequence = 0;
  function participant(id: string) {
    if (!participants.has(id)) participants.set(id, id);
  }
  function activate(id: string) {
    participant(id);
    const list = active.get(id) ?? [];
    const entry = { participant: id, begin: rows.length, depth: list.length };
    list.push(entry);
    activations.push(entry);
    active.set(id, list);
  }
  function deactivate(id: string) {
    const list = active.get(id);
    const activation = list?.pop();
    if (!activation) throw new Error(`No active lifeline for ${id}.`);
    activation.end = rows.length;
  }
  for (const [index, line] of lines.entries()) {
    try {
      const declaration = /^(?:participant|actor)\s+([\w-]+)(?:\s+as\s+(.+))?$/.exec(line);
      if (declaration) {
        participants.set(declaration[1]!, declaration[2] ?? declaration[1]!);
        continue;
      }
      if (line === 'autonumber') {
        autonumber = true;
        continue;
      }
      const activation = /^(activate|deactivate)\s+([\w-]+)$/.exec(line);
      if (activation) {
        if (activation[1] === 'activate') activate(activation[2]!);
        else deactivate(activation[2]!);
        continue;
      }
      const fragment = /^(loop|alt|opt|par|critical|break)\s+(.+)$/.exec(line);
      if (fragment) {
        if (stack.length >= 4)
          throw new Error('Sequence fragments support up to four nested levels.');
        const entry = {
          kind: fragment[1]!,
          text: fragment[2]!,
          row: rows.length,
          depth: stack.length,
        };
        fragments.push(entry);
        stack.push(entry);
        rows.push({ kind: 'fragment', text: `${entry.kind}: ${entry.text}`, divider: false });
        continue;
      }
      const divider = /^(else|and|option)\s*(.*)$/.exec(line);
      if (divider) {
        const parent = stack.at(-1);
        if (
          !parent ||
          (divider[1] === 'else' && parent.kind !== 'alt') ||
          (divider[1] === 'and' && parent.kind !== 'par') ||
          (divider[1] === 'option' && parent.kind !== 'critical')
        )
          throw new Error('Fragment separator has no matching block.');
        rows.push({ kind: 'fragment', text: `${divider[1]} ${divider[2]}`.trim(), divider: true });
        continue;
      }
      if (line === 'end') {
        const entry = stack.pop();
        if (!entry) throw new Error('Unexpected sequence end.');
        entry.end = rows.length;
        continue;
      }
      const note =
        /^Note\s+(left of|right of|over)\s+([\w-]+)(?:\s*,\s*([\w-]+))?\s*:\s*(.+)$/i.exec(line);
      if (note) {
        participant(note[2]!);
        participant(note[3] ?? note[2]!);
        rows.push({
          kind: 'note',
          from: note[2]!,
          to: note[3] ?? note[2]!,
          placement: note[1]!.toLowerCase() as 'left of' | 'right of' | 'over',
          text: note[4]!,
        });
        continue;
      }
      const message = /^([\w-]+?)\s*(-->>|->>|-->|->)\s*([+-])?\s*([\w-]+)\s*:\s*(.+)$/.exec(line);
      if (!message) throw new Error('Unsupported sequence statement.');
      const [, from, operator, activationMark, to, text] = message as unknown as [
        string,
        string,
        string,
        string | undefined,
        string,
        string,
      ];
      participant(from);
      participant(to);
      if (activationMark === '+') activate(to);
      sequence++;
      rows.push({
        kind: 'message',
        from,
        to,
        text: autonumber ? `${sequence}. ${text}` : text,
        dashed: operator.startsWith('--'),
        arrow: operator.endsWith('>>'),
      });
      if (activationMark === '-') deactivate(from);
    } catch (reason) {
      throw new Error(
        `Statement ${index + 1}: ${reason instanceof Error ? reason.message : 'Invalid sequence diagram.'}`
      );
    }
  }
  if (stack.length) throw new Error('Close every sequence fragment with end.');
  if (
    !participants.size ||
    participants.size > 20 ||
    rows.length > 100 ||
    activations.length > 80 ||
    [...participants.values(), ...rows.map(row => row.text)].some(text => text.length > 100)
  )
    throw new Error('Use 1–20 participants, up to 100 rows and labels up to 100 characters.');
  const result: DriplElement[] = [];
  const positions = new Map([...participants.keys()].map((key, index) => [key, index * 260 + 110]));
  const ink = '#352f28';
  const base = () => ({
    id: crypto.randomUUID(),
    strokeColor: ink,
    opacity: 1 as const,
    strokeWidth: 2,
    roughness: 1,
  });
  const yOf = (row: number) => 100 + row * 90;
  const label = (text: string, x: number, y: number, width: number) => ({
    ...createTextElement(
      { position: { x, y }, text, fontSize: 16, fontFamily: 'sans-serif' },
      base()
    ),
    width,
    height: 24,
    textAlign: 'center' as const,
  });
  const line = (points: Point[], dashed = false): DriplElement => {
    const x = Math.min(...points.map(point => point.x)),
      y = Math.min(...points.map(point => point.y));
    return {
      ...base(),
      type: 'line',
      x,
      y,
      width: Math.max(...points.map(point => point.x)) - x,
      height: Math.max(...points.map(point => point.y)) - y,
      points: points.map(point => ({ x: point.x - x, y: point.y - y })),
      strokeStyle: dashed ? 'dashed' : 'solid',
    };
  };
  const maxX = (participants.size - 1) * 260 + 220;
  for (const fragment of fragments) {
    const inset = fragment.depth * 16;
    const top = yOf(fragment.row) - 35;
    result.push({
      ...base(),
      type: 'rectangle',
      x: -30 + inset,
      y: top,
      width: maxX + 60 - inset * 2,
      height: Math.max(75, yOf(fragment.end ?? rows.length) - top - 25),
      strokeColor: '#868e96',
      backgroundColor: 'transparent',
      strokeStyle: 'dashed',
    });
  }
  for (const [key, name] of participants) {
    const x = positions.get(key)!;
    result.push({
      ...base(),
      type: 'rectangle',
      x: x - 90,
      y: 0,
      width: 180,
      height: 54,
      backgroundColor: '#f7f2e9',
      fillStyle: 'solid',
    });
    result.push(label(name, x - 86, 15, 172));
    result.push(
      line(
        [
          { x, y: 54 },
          { x, y: yOf(rows.length) + 35 },
        ],
        true
      )
    );
  }
  for (const item of activations) {
    const x = positions.get(item.participant)! + item.depth * 8 - 7;
    const y = yOf(item.begin) - 8;
    result.push({
      ...base(),
      type: 'rectangle',
      x,
      y,
      width: 14,
      height: Math.max(20, yOf(item.end ?? rows.length) - y),
      backgroundColor: '#e7dfcf',
      fillStyle: 'solid',
    });
  }
  for (const [index, row] of rows.entries()) {
    const y = yOf(index);
    if (row.kind === 'fragment') {
      if (row.divider)
        result.push(
          line(
            [
              { x: -20, y: y - 20 },
              { x: maxX + 20, y: y - 20 },
            ],
            true
          )
        );
      result.push(label(row.text, 0, y - 20, Math.min(maxX, 260)));
      continue;
    }
    const x = positions.get(row.from)!;
    const target = positions.get(row.to)!;
    if (row.kind === 'note') {
      const left =
        row.placement === 'left of'
          ? x - 235
          : row.placement === 'right of'
            ? x + 20
            : Math.min(x, target) - 90;
      const width = Math.max(180, Math.abs(x - target) + 180);
      result.push({
        ...base(),
        type: 'rectangle',
        x: left,
        y: y - 25,
        width,
        height: 66,
        backgroundColor: '#fff3bf',
        fillStyle: 'solid',
      });
      result.push(label(row.text, left + 8, y - 6, width - 16));
      continue;
    }
    const points: Point[] =
      x === target
        ? [
            { x, y },
            { x: x + 70, y },
            { x: x + 70, y: y + 35 },
            { x, y: y + 35 },
          ]
        : [
            { x, y },
            { x: target, y },
          ];
    const { arrow } = createArrowElement(
      { points, isComplete: true, isDragging: false, currentPoint: null },
      base()
    );
    result.push({
      ...arrow,
      strokeStyle: row.dashed ? 'dashed' : 'solid',
      arrowHeads: { start: 'none', end: row.arrow ? 'triangle' : 'none' },
    });
    result.push(
      label(row.text, Math.min(x, target) - 50, y - 28, Math.max(170, Math.abs(target - x) + 100))
    );
  }
  return result;
}
