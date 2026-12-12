import type { DriplElement } from './types/element';

const LEGACY_FRAME_GROUP_PREFIX = 'frame-';

/** Older scenes stored frame membership as a synthetic group. */
export function getLegacyFrameId(groupId: string | undefined): string | undefined {
  if (!groupId?.startsWith(LEGACY_FRAME_GROUP_PREFIX)) return undefined;
  return groupId.slice(LEGACY_FRAME_GROUP_PREFIX.length) || undefined;
}

/** Callers resolve the returned ID against the scene's live frames. */
export function getParentFrameId(element: DriplElement): string | undefined {
  if (element.type === 'frame') return undefined;
  return element.frameId ?? getLegacyFrameId(element.groupId);
}
