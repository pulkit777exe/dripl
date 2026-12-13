import type { DriplElement } from '@dripl/common';
import { computeSceneDelta } from './sceneDelta';

export type HealingAction =
  { kind: 'none' } | { kind: 'flush-pending' } | { kind: 'requeue'; elements: DriplElement[] };

export function decideHealingAction(
  isFirstSync: boolean,
  pending: DriplElement[] | null,
  prev: DriplElement[],
  current: DriplElement[]
): HealingAction {
  if (isFirstSync) return { kind: 'none' };
  if (pending) return { kind: 'flush-pending' };
  if (current === prev) return { kind: 'none' };
  const { added, updated, deleted, moved } = computeSceneDelta(prev, current);
  if (added.length > 0 || updated.length > 0 || deleted.length > 0 || moved.length > 0) {
    return { kind: 'requeue', elements: current };
  }
  return { kind: 'none' };
}
