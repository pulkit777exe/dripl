import { MAX_SCENE_ELEMENTS, type DriplElement, type LinearElement } from '@dripl/common';
import { getElementBounds } from '@dripl/math/intersection';
import { mutateElement } from '@dripl/element/mutateElement';
import { generateNKeysBetween } from 'fractional-indexing';
import { useCanvasStore } from '@/lib/store';
import { canTransformElement } from '@/lib/store/selection';
import { isFullyContainedInFrame } from './frame-membership';
import { recalculateBinding } from '@/utils/arrow-routing';
import { createArrowElement } from '@/utils/tools/arrow';
import { createTextElement } from '@/utils/tools/text';
import { getDefaultFontFamily } from '@/utils/fontPreferences';

export type FlowchartDirection = 'arrowleft' | 'arrowright' | 'arrowup' | 'arrowdown';

export function isFlowchartNode(element: DriplElement): boolean {
  return (
    !element.isDeleted &&
    ['rectangle', 'ellipse', 'diamond'].includes(element.type) &&
    !element.groupId &&
    element.chartPart === undefined
  );
}

export function connectedComponent(
  elements: readonly DriplElement[],
  startId: string
): Set<string> {
  const live = new Set(elements.filter(element => !element.isDeleted).map(element => element.id));
  if (!live.has(startId)) return new Set();
  const adjacency = new Map<string, Set<string>>();
  for (const item of elements) {
    if (item.isDeleted || (item.type !== 'arrow' && item.type !== 'line')) continue;
    const arrow = item as LinearElement;
    const a = arrow.startBinding?.elementId;
    const b = arrow.endBinding?.elementId;
    if (!a || !b || !live.has(a) || !live.has(b)) continue;
    adjacency.set(arrow.id, new Set([a, b]));
    for (const [source, target] of [
      [a, b],
      [b, a],
    ]) {
      const adjacent = adjacency.get(source!) ?? new Set<string>();
      adjacent.add(target!);
      adjacent.add(arrow.id);
      adjacency.set(source!, adjacent);
    }
  }
  const selected = new Set([startId]);
  const queue = [startId];
  for (let index = 0; index < queue.length; index++) {
    for (const target of adjacency.get(queue[index]!) ?? []) {
      if (!selected.has(target)) {
        selected.add(target);
        queue.push(target);
      }
    }
  }
  for (const item of elements) {
    if (!item.isDeleted && item.containerId && selected.has(item.containerId))
      selected.add(item.id);
  }
  return selected;
}

export function createConnectedNode(sourceId: string, direction: FlowchartDirection): boolean {
  const state = useCanvasStore.getState();
  const source = state.elementsById.get(sourceId);
  if (
    state.readOnly ||
    !source ||
    !isFlowchartNode(source) ||
    !canTransformElement(source, state.elementLocks, state.userId) ||
    state.elements.length + 3 > MAX_SCENE_ELEMENTS
  )
    return false;
  const horizontal = direction === 'arrowleft' || direction === 'arrowright';
  const sign = direction === 'arrowleft' || direction === 'arrowup' ? -1 : 1;
  const width = Math.max(source.width, 100);
  const height = Math.max(source.height, 64);
  const bounds = getElementBounds(source);
  const x = bounds.x + bounds.width / 2 - width / 2;
  const y = bounds.y + bounds.height / 2 - height / 2;
  const offset = (horizontal ? (bounds.width + width) / 2 : (bounds.height + height) / 2) + 100;
  const node: DriplElement = {
    id: crypto.randomUUID(),
    type: source.type as 'rectangle' | 'ellipse' | 'diamond',
    x,
    y,
    width,
    height,
    strokeColor: source.strokeColor,
    backgroundColor: source.backgroundColor,
    fillStyle: source.fillStyle,
    strokeStyle: source.strokeStyle,
    roughness: source.roughness,
    strokeWidth: source.strokeWidth,
    opacity: source.opacity,
    roundness: source.roundness,
  };
  const obstacles = state.elements
    .filter(
      element =>
        !element.isDeleted &&
        element.type !== 'frame' &&
        element.type !== 'arrow' &&
        element.type !== 'line'
    )
    .map(getElementBounds);
  let placed = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const distance = sign * (offset + attempt * ((horizontal ? width : height) + 100));
    node.x = x + (horizontal ? distance : 0);
    node.y = y + (horizontal ? 0 : distance);
    if (Math.abs(node.x) > 100000 || Math.abs(node.y) > 100000) return false;
    if (
      !obstacles.some(
        box =>
          node.x < box.x + box.width + 20 &&
          node.x + width + 20 > box.x &&
          node.y < box.y + box.height + 20 &&
          node.y + height + 20 > box.y
      )
    ) {
      placed = true;
      break;
    }
  }
  if (!placed) return false;
  const frame = source.frameId ? state.elementsById.get(source.frameId) : undefined;
  if (frame?.type === 'frame' && isFullyContainedInFrame(node, frame)) node.frameId = frame.id;
  const [startFocus, endFocus] = horizontal
    ? sign > 0
      ? [0.375, 0.875]
      : [0.875, 0.375]
    : sign > 0
      ? [0.625, 0.125]
      : [0.125, 0.625];
  const start = recalculateBinding({ elementId: source.id, focus: startFocus! }, source);
  const end = recalculateBinding({ elementId: node.id, focus: endFocus! }, node);
  const { arrow } = createArrowElement(
    { points: [start, end], isComplete: true, isDragging: false, currentPoint: null },
    {
      id: crypto.randomUUID(),
      strokeColor: source.strokeColor,
      strokeWidth: source.strokeWidth,
      roughness: source.roughness,
      opacity: source.opacity,
    },
    {
      startBinding: { elementId: source.id, fixedPoint: { x: startFocus!, y: 0.5 }, mode: 'orbit' },
      endBinding: { elementId: node.id, fixedPoint: { x: endFocus!, y: 0.5 }, mode: 'orbit' },
    }
  );
  if (node.frameId) arrow.frameId = node.frameId;
  const text = createTextElement(
    {
      position: { x: node.x + 10, y: node.y },
      text: 'New node',
      fontSize: 16,
      fontFamily: getDefaultFontFamily(),
    },
    { id: crypto.randomUUID(), strokeColor: source.strokeColor, opacity: source.opacity }
  );
  node.boundElements = [
    { id: text.id, type: 'text' },
    { id: arrow.id, type: 'arrow' },
  ];
  const label: DriplElement = {
    ...text,
    width: width - 20,
    height,
    containerId: node.id,
    frameId: node.frameId,
    textAlign: 'center',
    verticalAlign: 'middle',
  };
  const keys = generateNKeysBetween(state.elements.at(-1)?.fractionalIndex ?? null, null, 3);
  const additions = [arrow, node, label].map((item, index) => ({
    ...item,
    fractionalIndex: keys[index],
  }));
  const updatedSource = mutateElement(source, {
    boundElements: [...(source.boundElements ?? []), { id: arrow.id, type: 'arrow' }],
  });
  const scene = [
    ...state.elements.map(element => (element.id === source.id ? updatedSource : element)),
    ...additions,
  ];
  state.setElements(scene);
  state.setSelectedIds(new Set([node.id]));
  window.dispatchEvent(
    new CustomEvent('dripl:fit-elements', { detail: { elementIds: [source.id, node.id] } })
  );
  return true;
}
