import type { DriplElement, LinearElement } from '@dripl/common';

export interface NormalizedLink {
  changed: boolean;
  value: string | undefined;
}

const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function normalizeLinkInput(raw: string, committed: string): NormalizedLink {
  const trimmed = raw.trim();
  if (trimmed === committed) return { changed: false, value: undefined };
  if (trimmed === '') return { changed: true, value: undefined };
  return {
    changed: true,
    value: SCHEME.test(trimmed) || internalElementId(trimmed) ? trimmed : `https://${trimmed}`,
  };
}

export function internalElementId(link?: string): string | null {
  if (!link?.startsWith('#element=')) return null;
  try {
    const id = decodeURIComponent(link.slice(9));
    return id && id.length <= 100 ? id : null;
  } catch {
    return null;
  }
}

export function navigateToElement(id: string): void {
  window.dispatchEvent(new CustomEvent('dripl:navigate-element', { detail: { id } }));
}

export function connectedElementInDirection(
  elements: readonly DriplElement[],
  source: DriplElement,
  direction: 'arrowleft' | 'arrowright' | 'arrowup' | 'arrowdown'
): string | null {
  const ids = new Set<string>();
  for (const element of elements) {
    if (element.isDeleted || (element.type !== 'arrow' && element.type !== 'line')) continue;
    const arrow = element as LinearElement;
    if (arrow.startBinding?.elementId === source.id && arrow.endBinding?.elementId)
      ids.add(arrow.endBinding.elementId);
    if (arrow.endBinding?.elementId === source.id && arrow.startBinding?.elementId)
      ids.add(arrow.startBinding.elementId);
  }
  let nearest: string | null = null;
  let score = Infinity;
  const horizontal = direction === 'arrowleft' || direction === 'arrowright';
  const sign = direction === 'arrowleft' || direction === 'arrowup' ? -1 : 1;
  for (const element of elements) {
    if (element.isDeleted || !ids.has(element.id) || element.id === source.id) continue;
    const dx = element.x + element.width / 2 - source.x - source.width / 2;
    const dy = element.y + element.height / 2 - source.y - source.height / 2;
    const forward = sign * (horizontal ? dx : dy);
    if (forward <= (horizontal ? source.width : source.height) / 2) continue;
    const distance = Math.hypot(forward, 2 * (horizontal ? dy : dx));
    if (distance < score) {
      score = distance;
      nearest = element.id;
    }
  }
  return nearest;
}

export function elementDeepLink(pageUrl: string, id: string): string {
  const url = new URL(pageUrl);
  url.searchParams.set('element', id);
  return url.toString();
}

export function elementIdFromPageUrl(pageUrl: string): string | null {
  const id = new URL(pageUrl).searchParams.get('element');
  return id && id.length <= 100 ? id : null;
}
