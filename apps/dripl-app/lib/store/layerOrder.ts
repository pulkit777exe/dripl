import type { DriplElement } from '@dripl/common';
import { getLegacyFrameId, getParentFrameId } from '@dripl/common/frame-membership';
import { mutateElement } from '@dripl/element/mutateElement';
import { generateNKeysBetween } from 'fractional-indexing';

type Unit = { elements: DriplElement[]; selected: boolean };
type Units = Map<string, Unit>;
type Direction = 1 | -1;
type Move = { ids: Set<string>; insertions: Map<string, DriplElement[][]> };

function addToUnit(units: Units, key: string, element: DriplElement, selected: boolean) {
  const unit = units.get(key);
  if (unit) {
    unit.elements.push(element);
    unit.selected ||= selected;
  } else {
    units.set(key, { elements: [element], selected });
  }
}

function planMove(
  units: Units,
  direction: Direction,
  toEdge: boolean,
  move: Move,
  canMove: (element: DriplElement) => boolean
) {
  // Traverse from the destination edge, so one loop handles both directions.
  let order = [...units.values()];
  if (direction === 1) order.reverse();
  const selected = new Set(order.filter(unit => unit.selected && unit.elements.every(canMove)));
  const moving = new Set<Unit>();

  if (toEdge) {
    const remaining = order.filter(unit => !selected.has(unit));
    if (!remaining.length || order.slice(0, selected.size).every(unit => selected.has(unit))) {
      return;
    }
    const front = order.filter(unit => selected.has(unit));
    for (const unit of front) moving.add(unit);
    order = [...front, ...remaining];
  } else {
    for (let index = 1; index < order.length; index += 1) {
      const unit = order[index]!;
      const neighbor = order[index - 1]!;
      if (!selected.has(unit) || selected.has(neighbor)) continue;
      order[index - 1] = unit;
      order[index] = neighbor;
      moving.add(unit);
    }
  }

  // Insert a moved run next to a stationary sibling. Leave the rest of the
  // underlying array untouched, even if a legacy group is interleaved.
  let pending: DriplElement[][] = [];
  for (const unit of order) {
    if (moving.has(unit)) {
      pending.push(unit.elements);
      for (const element of unit.elements) move.ids.add(element.id);
    } else if (pending.length) {
      const anchor = direction === 1 ? unit.elements.at(-1)! : unit.elements[0]!;
      move.insertions.set(anchor.id, direction === 1 ? pending.reverse() : pending);
      pending = [];
    }
  }
}

function applyMove(elements: DriplElement[], direction: Direction, move: Move): DriplElement[] {
  if (!move.ids.size) return elements;
  return elements.flatMap(element => {
    if (move.ids.has(element.id)) return [];
    const insert = move.insertions.get(element.id);
    if (!insert) return [element];
    const run = insert.flat();
    return direction === 1 ? [element, ...run] : [...run, element];
  });
}

export function reorderLayers(
  elements: DriplElement[],
  ids: string[],
  direction: Direction,
  toEdge: boolean,
  canMove: (element: DriplElement) => boolean
): DriplElement[] {
  const live = elements.filter(element => !element.isDeleted);
  const byId = new Map(live.map(element => [element.id, element]));
  const frames = new Map(live.filter(element => element.type === 'frame').map(el => [el.id, el]));

  function container(element: DriplElement): DriplElement {
    if (element.type !== 'text') return element;
    const id = element.containerId ?? element.boundElementId;
    const owner = typeof id === 'string' ? byId.get(id) : undefined;
    return owner && owner.type !== 'text' ? owner : element;
  }

  function parentFrame(element: DriplElement): DriplElement | undefined {
    const id = getParentFrameId(element);
    return id ? frames.get(id) : undefined;
  }

  function unitKey(element: DriplElement): string {
    const legacyFrameId = getLegacyFrameId(element.groupId);
    if (element.groupId && (!legacyFrameId || !frames.has(legacyFrameId))) {
      return `group:${element.groupId}`;
    }
    return `element:${element.id}`;
  }

  const selection = new Set<string>();
  const selectedRoots = new Set<string>();
  const selectedFrames = new Set<string>();
  for (const id of ids) {
    const element = byId.get(id);
    if (!element || !canMove(element)) continue;
    const anchor = container(element);
    selection.add(anchor.id);
    const frame = parentFrame(anchor);
    if (frame) selectedFrames.add(frame.id);
    else selectedRoots.add(unitKey(anchor));
  }
  if (!selection.size) return elements;

  const frameScopes = new Map<string, Units>();
  if (selectedFrames.size) {
    for (const element of live) {
      const anchor = container(element);
      const frame = parentFrame(anchor);
      if (!frame || !selectedFrames.has(frame.id) || selectedRoots.has(unitKey(frame))) continue;
      let scope = frameScopes.get(frame.id);
      if (!scope) frameScopes.set(frame.id, (scope = new Map()));
      addToUnit(scope, unitKey(anchor), element, selection.has(anchor.id));
    }
  }

  const withinFrames: Move = { ids: new Set(), insertions: new Map() };
  for (const scope of frameScopes.values())
    planMove(scope, direction, toEdge, withinFrames, canMove);
  const innerOrder = applyMove(elements, direction, withinFrames);

  const rootScope: Units = new Map();
  if (selectedRoots.size) {
    for (const element of innerOrder) {
      if (element.isDeleted) continue;
      const anchor = container(element);
      const key = unitKey(parentFrame(anchor) ?? anchor);
      addToUnit(rootScope, key, element, selectedRoots.has(key));
    }
  }
  const betweenFrames: Move = { ids: new Set(), insertions: new Map() };
  planMove(rootScope, direction, toEdge, betweenFrames, canMove);
  const next = applyMove(innerOrder, direction, betweenFrames);

  const moved = new Set([...withinFrames.ids, ...betweenFrames.ids]);
  for (let index = 0; index < next.length;) {
    if (!moved.has(next[index]!.id)) {
      index += 1;
      continue;
    }
    const start = index;
    while (index < next.length && moved.has(next[index]!.id)) index += 1;
    const keys = generateNKeysBetween(
      next[start - 1]?.fractionalIndex ?? null,
      next[index]?.fractionalIndex ?? null,
      index - start
    );
    for (let member = start; member < index; member += 1) {
      next[member] = mutateElement(next[member]!, { fractionalIndex: keys[member - start]! });
    }
  }
  return next;
}
