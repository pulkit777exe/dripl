import {
  ChartDefinitionSchema,
  MAX_SCENE_ELEMENTS,
  type ChartDefinition,
  type DriplElement,
} from '@dripl/common';
import { generateNKeysBetween } from 'fractional-indexing';
import { useCanvasStore } from '@/lib/store';
import { canTransformElement, groupAncestry } from '@/lib/store/selection';
import { getSceneBounds } from '@/utils/export/bounds';
import { chartElements } from './chart-data';
import { internalElementId } from './link';

export interface EditableChart {
  groupId: string;
  definition: ChartDefinition;
  members: DriplElement[];
}

export function findEditableChart(
  elements: readonly DriplElement[],
  selection: ReadonlySet<string>
): EditableChart | null {
  const selected = elements.filter(element => selection.has(element.id) && !element.isDeleted);
  const groupId = selected[0] ? groupAncestry(selected[0])[0] : undefined;
  if (!groupId || selected.some(element => groupAncestry(element)[0] !== groupId)) return null;
  const members = elements.filter(
    element => groupAncestry(element)[0] === groupId && !element.isDeleted
  );
  const anchor = members.find(element => element.chartPart === 0);
  const parsed = ChartDefinitionSchema.safeParse(anchor?.chart);
  if (!parsed.success || parsed.data.partCount !== members.length) return null;
  const parts = new Set(members.map(element => element.chartPart));
  if (
    parts.size !== members.length ||
    members.some(
      element =>
        !Number.isInteger(element.chartPart) ||
        element.chartPart! < 0 ||
        element.chartPart! >= members.length ||
        element.frameId !== anchor?.frameId ||
        (element.chartPart !== 0 && element.chart !== undefined)
    )
  )
    return null;
  return { groupId, definition: parsed.data, members };
}

export function replaceChart(
  snapshot: EditableChart,
  definition: Pick<ChartDefinition, 'kind' | 'data' | 'options'>
): string | null {
  const state = useCanvasStore.getState();
  const current = findEditableChart(
    state.elements,
    new Set(snapshot.members.map(member => member.id))
  );
  if (
    state.readOnly ||
    !current ||
    current.groupId !== snapshot.groupId ||
    JSON.stringify(current.members) !== JSON.stringify(snapshot.members)
  )
    return 'This chart changed while the editor was open. Close and reopen it to try again.';

  if (
    current.members.some(element => !canTransformElement(element, state.elementLocks, state.userId))
  )
    return 'Unlock every chart element before editing the chart.';

  const ids = new Set(current.members.map(element => element.id));
  // Chart regeneration can change the number and meaning of native shapes.
  // Require detaching any explicit links or connectors before replacing them.
  if (
    current.members.some(
      element => element.link || element.boundElements?.length || element.containerId
    ) ||
    state.elements.some(
      element =>
        !ids.has(element.id) && !element.isDeleted && ids.has(internalElementId(element.link) ?? '')
    )
  )
    return 'Remove links and bound connectors from the chart before editing its data.';

  const generated = chartElements(definition.data, definition.kind, definition.options);
  if (!generated.length || !ChartDefinitionSchema.safeParse(generated[0]?.chart).success)
    return 'Enter valid chart data.';
  const remaining = state.elements.filter(element => !ids.has(element.id));
  if (remaining.length + generated.length > MAX_SCENE_ELEMENTS)
    return 'This chart exceeds the canvas element limit.';

  const originalBounds = getSceneBounds(current.members);
  const newBounds = getSceneBounds(generated);
  const index = state.elements.findIndex(element => ids.has(element.id));
  const previous = state.elements[index - 1]?.fractionalIndex ?? null;
  const next =
    state.elements.slice(index).find(element => !ids.has(element.id))?.fractionalIndex ?? null;
  const keys = generateNKeysBetween(previous, next, generated.length);
  const replacements = generated.map((element, part) => ({
    ...element,
    id: crypto.randomUUID(),
    groupId: current.members[0]?.groupId ?? current.groupId,
    groupIds: current.members[0]?.groupIds,
    frameId: current.members[0]?.frameId,
    x: element.x + originalBounds.minX - newBounds.minX,
    y: element.y + originalBounds.minY - newBounds.minY,
    fractionalIndex: keys[part],
  }));
  if (replacements.some(element => Math.abs(element.x) > 100000 || Math.abs(element.y) > 100000))
    return 'Move the chart closer to the canvas origin before expanding it.';

  state.setElements([...remaining, ...replacements]);
  state.setSelectedIds(new Set(replacements.map(element => element.id)));
  return null;
}
