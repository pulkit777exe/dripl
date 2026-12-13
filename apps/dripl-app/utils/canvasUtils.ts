import type { DriplElement } from '@dripl/common';
import { getDefaultFontFamily } from './fontPreferences';

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

export function normalizeElement(element: DriplElement): DriplElement {
  const normalized = {
    ...element,
    id: element.id || generateId(),
    type: element.type || 'rectangle',
    x: element.x ?? 0,
    y: element.y ?? 0,
    width: element.width ?? 100,
    height: element.height ?? 100,
    angle: Number.isFinite(element.angle) ? element.angle : 0,
    version: element.version || 1,
    versionNonce: Number.isFinite(element.versionNonce)
      ? element.versionNonce
      : Math.floor(Math.random() * 2_147_483_647),
    opacity: typeof element.opacity === 'number' ? element.opacity : 1,
    strokeColor: element.strokeColor || '#000000',
    strokeWidth: element.strokeWidth ?? 2,
    strokeStyle: element.strokeStyle || 'solid',
    backgroundColor: element.backgroundColor || 'transparent',
    fillStyle: element.fillStyle || 'hachure',
    roughness: element.roughness ?? 1,
    isDeleted: element.isDeleted || false,
    updated: element.updated || Date.now(),
  } as DriplElement;

  normalized.width = Math.max(normalized.width, 1);
  normalized.height = Math.max(normalized.height, 1);

  if (typeof normalized.angle === 'number' && Number.isFinite(normalized.angle)) {
    normalized.angle = normalized.angle % (2 * Math.PI);
    if (normalized.angle < 0) {
      normalized.angle += 2 * Math.PI;
    }
  } else {
    normalized.angle = 0;
  }

  if (
    (normalized.type === 'line' || normalized.type === 'arrow' || normalized.type === 'freedraw') &&
    (!normalized.points || !Array.isArray(normalized.points))
  ) {
    normalized.points = [];
  }

  if (normalized.type === 'text' && !normalized.text) {
    normalized.text = '';
    normalized.fontSize = normalized.fontSize || 20;
    normalized.fontFamily = normalized.fontFamily || getDefaultFontFamily();
  }

  if (normalized.type === 'image' && !normalized.src) {
    normalized.src = '';
  }

  if (normalized.type === 'frame' && typeof normalized.padding !== 'number') {
    normalized.padding = 20;
  }

  return normalized;
}
