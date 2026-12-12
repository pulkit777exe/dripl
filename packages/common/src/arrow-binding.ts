import type { DriplElement } from './types/element';

const BINDABLE_TYPES = new Set(['rectangle', 'ellipse', 'diamond', 'image', 'frame']);

/**
 * Whether an element can be bound to by an arrow.
 * The bindable set is BINDABLE_TYPES below; keep the two in sync.
 */
export function isBindableElement(el: DriplElement): boolean {
  return BINDABLE_TYPES.has(el.type);
}

/** Normalize the legacy detached endpoint representation at stored-data boundaries. */
export function normalizeLegacyArrowBindings<T>(element: T): T {
  if (!element || typeof element !== 'object') return element;
  const record = element as Record<string, unknown>;
  if (record.type !== 'arrow' && record.type !== 'line') return element;
  if (record.startBinding !== null && record.endBinding !== null) return element;
  const normalized = { ...record };
  if (normalized.startBinding === null) delete normalized.startBinding;
  if (normalized.endBinding === null) delete normalized.endBinding;
  return normalized as T;
}

/** Rebuild reverse arrow references from endpoint bindings when restoring a scene. */
export function repairBindings(elements: DriplElement[]): DriplElement[] {
  const live = new Map(
    elements.filter(element => !element.isDeleted).map(element => [element.id, element])
  );
  const arrowsByTarget = new Map<string, Set<string>>();
  const normalized = elements.map(value => {
    const element = normalizeLegacyArrowBindings(value);
    if (element.isDeleted || (element.type !== 'arrow' && element.type !== 'line')) return element;

    let arrow = element;
    for (const key of ['startBinding', 'endBinding'] as const) {
      const binding = arrow[key];
      if (!binding) continue;
      const target = live.get(binding.elementId);
      if (!target || !isBindableElement(target)) {
        arrow = { ...arrow, [key]: undefined };
        continue;
      }
      const refs = arrowsByTarget.get(target.id) ?? new Set<string>();
      refs.add(arrow.id);
      arrowsByTarget.set(target.id, refs);
    }
    return arrow;
  });

  let changed = false;
  const repaired = normalized.map((element, index) => {
    changed ||= element !== elements[index];
    const arrows = arrowsByTarget.get(element.id);
    const refs = element.boundElements;
    if (!refs && !arrows) return element;
    const seen = new Set<string>();
    const next = (refs ?? []).filter(ref => {
      const valid = ref.type === 'arrow' ? arrows?.has(ref.id) : live.get(ref.id)?.type === 'text';
      if (!valid || seen.has(ref.id)) return false;
      seen.add(ref.id);
      return true;
    });
    for (const id of [...(arrows ?? [])].sort()) {
      if (!seen.has(id)) next.push({ id, type: 'arrow' });
    }
    if (refs?.length === next.length && refs.every((ref, index) => ref === next[index]))
      return element;
    changed = true;
    return { ...element, boundElements: next };
  });
  return changed ? repaired : elements;
}
