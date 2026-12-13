import type { DriplElement } from './types/element';

export type VersionedElement = Pick<DriplElement, 'version' | 'versionNonce'>;

export function compareFractionalIndex(a?: string, b?: string): number {
  const ai = a ?? '';
  const bi = b ?? '';
  if (ai === bi) return 0;
  if (ai === '') return -1;
  if (bi === '') return 1;
  return ai < bi ? -1 : 1;
}

export function compareElementFreshness(
  incoming: VersionedElement,
  existing: VersionedElement
): number {
  const incomingVersion = incoming.version ?? 0;
  const existingVersion = existing.version ?? 0;
  if (incomingVersion !== existingVersion) return incomingVersion - existingVersion;
  return (existing.versionNonce ?? 0) - (incoming.versionNonce ?? 0);
}

export function shouldAcceptElement(
  incoming: VersionedElement,
  existing: VersionedElement | undefined
): boolean {
  if (!existing) return true;
  const bothLegacy =
    incoming.version === undefined &&
    incoming.versionNonce === undefined &&
    existing.version === undefined &&
    existing.versionNonce === undefined;
  return bothLegacy || compareElementFreshness(incoming, existing) > 0;
}
