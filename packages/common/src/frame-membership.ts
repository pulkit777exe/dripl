import type { DriplElement } from './types/element';

const LEGACY_FRAME_GROUP_PREFIX = 'frame-';

export function getLegacyFrameId(groupId: string | undefined): string | undefined {
  if (!groupId?.startsWith(LEGACY_FRAME_GROUP_PREFIX)) return undefined;
  return groupId.slice(LEGACY_FRAME_GROUP_PREFIX.length) || undefined;
}

export function getParentFrameId(element: DriplElement): string | undefined {
  if (element.type === 'frame') return undefined;
  return element.frameId ?? getLegacyFrameId(element.groupId);
}
