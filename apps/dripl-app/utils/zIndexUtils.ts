import type { DriplElement } from '@dripl/common';
import { compareFractionalIndex } from '@dripl/common/reconciliation';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

export function compareZOrder(a: DriplElement, b: DriplElement): number {
  const order = compareFractionalIndex(a.fractionalIndex, b.fractionalIndex);
  if (order !== 0) return order;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function sortElementsByZIndex(elements: DriplElement[]): DriplElement[] {
  return [...elements].sort(compareZOrder);
}

export function repairFractionalIndexes(elements: DriplElement[]): DriplElement[] {
  const sorted = sortElementsByZIndex(elements);
  const repaired: DriplElement[] = [];
  let lower: string | null = null;
  let pending: DriplElement[] = [];

  function flush(upper: string | null) {
    const keys = generateNKeysBetween(lower, upper, pending.length);
    pending.forEach((element, index) => {
      repaired.push({ ...element, fractionalIndex: keys[index]! });
    });
    pending = [];
  }

  for (const element of sorted) {
    const key = element.fractionalIndex;
    if (!key || key === lower || !isValidFractionalIndex(key)) {
      pending.push(element);
      continue;
    }
    flush(key);
    repaired.push(element);
    lower = key;
  }
  flush(null);
  return repaired.every((element, index) => element === elements[index]) ? elements : repaired;
}

export function isValidFractionalIndex(key: string): boolean {
  if (!/^[a-zA-Z][a-zA-Z0-9]+$/.test(key)) return false;
  try {
    generateKeyBetween(null, key);
    return true;
  } catch {
    return false;
  }
}

export function bringToFront(element: DriplElement, elements: DriplElement[]): DriplElement {
  const sorted = sortElementsByZIndex(elements);
  const last = sorted[sorted.length - 1];
  const newIdx = generateKeyBetween(last?.fractionalIndex ?? null, null);
  return { ...element, fractionalIndex: newIdx };
}

export function sendToBack(element: DriplElement, elements: DriplElement[]): DriplElement {
  const sorted = sortElementsByZIndex(elements);
  const first = sorted[0];
  const newIdx = generateKeyBetween(null, first?.fractionalIndex ?? null);
  return { ...element, fractionalIndex: newIdx };
}

export function bringForward(element: DriplElement, elements: DriplElement[]): DriplElement {
  const sorted = sortElementsByZIndex(elements);
  const currentIndex = sorted.findIndex(el => el.id === element.id);

  if (currentIndex === -1 || currentIndex === sorted.length - 1) {
    return element;
  }

  const nextElement = sorted[currentIndex + 1];
  const afterNext = sorted[currentIndex + 2];
  if (!nextElement) return element;

  const newIdx = generateKeyBetween(
    nextElement.fractionalIndex ?? null,
    afterNext?.fractionalIndex ?? null
  );
  return { ...element, fractionalIndex: newIdx };
}

export function sendBackward(element: DriplElement, elements: DriplElement[]): DriplElement {
  const sorted = sortElementsByZIndex(elements);
  const currentIndex = sorted.findIndex(el => el.id === element.id);

  if (currentIndex === -1 || currentIndex === 0) {
    return element;
  }

  const prevElement = sorted[currentIndex - 1];
  const beforePrev = sorted[currentIndex - 2];
  if (!prevElement) return element;

  const newIdx = generateKeyBetween(
    beforePrev?.fractionalIndex ?? null,
    prevElement.fractionalIndex ?? null
  );
  return { ...element, fractionalIndex: newIdx };
}
