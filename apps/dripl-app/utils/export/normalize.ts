import { internalElementId } from '@/lib/canvas/link';
import { v4 as uuidv4 } from 'uuid';
import { ChartDefinitionSchema, ElementSchema, type DriplElement } from '@dripl/common';

export type JsonRecord = Record<string, unknown>;

export function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function finiteNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizePoints(
  value: unknown,
  minimum: number
): Array<{ x: number; y: number }> | null {
  if (!Array.isArray(value) || value.length < minimum || value.length > 20_000) return null;
  const points: Array<{ x: number; y: number }> = [];
  for (const point of value) {
    const x = Array.isArray(point) ? point[0] : isJsonRecord(point) ? point.x : undefined;
    const y = Array.isArray(point) ? point[1] : isJsonRecord(point) ? point.y : undefined;
    const px = finiteNumber(x, Number.NaN);
    const py = finiteNumber(y, Number.NaN);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
    points.push({ x: px, y: py });
  }
  return points;
}

export function isSafeImageSource(value: string): boolean {
  if (value.startsWith('/')) return !value.startsWith('//');
  if (value.startsWith('data:')) return /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value);
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeBinding(value: unknown): JsonRecord | undefined {
  if (!isJsonRecord(value) || typeof value.elementId !== 'string') return undefined;
  const rawFixedPoint = value.fixedPoint;
  const fixedPoint = Array.isArray(rawFixedPoint)
    ? { x: finiteNumber(rawFixedPoint[0], 0), y: finiteNumber(rawFixedPoint[1], 0) }
    : isJsonRecord(rawFixedPoint)
      ? { x: finiteNumber(rawFixedPoint.x, 0), y: finiteNumber(rawFixedPoint.y, 0) }
      : { x: 0, y: 0 };
  return {
    elementId: value.elementId,
    fixedPoint,
    mode: value.mode === 'orbit' ? 'orbit' : 'inside',
  };
}

function contentNonce(element: JsonRecord): number {
  const content: JsonRecord = {};
  for (const [key, value] of Object.entries(element)) {
    if (key === 'version' || key === 'versionNonce' || key === 'updatedAt') continue;
    content[key] = value;
  }
  const material = JSON.stringify(content);
  let hash = 0x811c9dc5;
  for (let index = 0; index < material.length; index += 1) {
    hash ^= material.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 2_147_483_647;
}

export function normalizeImportedElement(value: unknown, files: JsonRecord): DriplElement | null {
  if (!isJsonRecord(value)) return null;
  const rawType = typeof value.type === 'string' ? value.type : 'rectangle';
  const type = rawType === 'embeddable' ? 'embed' : rawType === 'magicframe' ? 'frame' : rawType;
  if (
    ![
      'rectangle',
      'ellipse',
      'diamond',
      'line',
      'arrow',
      'freedraw',
      'text',
      'image',
      'frame',
      'embed',
      'path',
    ].includes(type)
  ) {
    return null;
  }

  const id = typeof value.id === 'string' && value.id.length > 0 ? value.id : uuidv4();
  const x = finiteNumber(value.x, 0);
  const y = finiteNumber(value.y, 0);
  const width = Math.max(
    0,
    finiteNumber(value.width, type === 'line' || type === 'arrow' ? 1 : 100)
  );
  const height = Math.max(
    0,
    finiteNumber(value.height, type === 'line' || type === 'arrow' ? 1 : 100)
  );
  const points = normalizePoints(value.points, type === 'freedraw' || type === 'path' ? 1 : 2);
  const normalized: JsonRecord = {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: finiteNumber(value.angle, 0),
    strokeColor: typeof value.strokeColor === 'string' ? value.strokeColor : '#1e1e1e',
    backgroundColor:
      typeof value.backgroundColor === 'string' ? value.backgroundColor : 'transparent',
    fillColor:
      typeof value.fillColor === 'string'
        ? value.fillColor
        : typeof value.backgroundColor === 'string'
          ? value.backgroundColor
          : 'transparent',
    strokeWidth: finiteNumber(value.strokeWidth, 2),
    strokeStyle:
      value.strokeStyle === 'dashed' || value.strokeStyle === 'dotted'
        ? value.strokeStyle
        : 'solid',
    roughness: finiteNumber(value.roughness, 1),
    opacity: finiteNumber(value.opacity, 1),
    locked: value.locked === true,
    isDeleted: value.isDeleted === true,
    version: Number.isInteger(value.version) && (value.version as number) >= 0 ? value.version : 1,
    updatedAt: Date.now(),
  };

  if (typeof value.fractionalIndex === 'string') normalized.fractionalIndex = value.fractionalIndex;
  else if (typeof value.index === 'string') normalized.fractionalIndex = value.index;
  if (typeof value.groupId === 'string') normalized.groupId = value.groupId;
  if (
    Array.isArray(value.groupIds) &&
    value.groupIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 100)
  ) {
    const ancestry = [
      ...new Set(
        value.groupIds.filter(
          (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 100
        )
      ),
    ].slice(0, 32);
    if (ancestry.length && (!normalized.groupId || ancestry.at(-1) === normalized.groupId)) {
      normalized.groupIds = ancestry;
      normalized.groupId = ancestry.at(-1);
    }
  }
  const chart = ChartDefinitionSchema.safeParse(value.chart);
  if (chart.success) normalized.chart = chart.data;
  if (
    Number.isInteger(value.chartPart) &&
    Number(value.chartPart) >= 0 &&
    Number(value.chartPart) < 1000
  )
    normalized.chartPart = value.chartPart;
  if (typeof value.frameId === 'string') normalized.frameId = value.frameId;
  if (Array.isArray(value.boundElements)) {
    const boundElements = value.boundElements.flatMap(bound => {
      if (!isJsonRecord(bound) || typeof bound.id !== 'string') return [];
      if (bound.type !== 'arrow' && bound.type !== 'text') return [];
      return [{ id: bound.id, type: bound.type }];
    });
    if (boundElements.length > 0) normalized.boundElements = boundElements;
  }
  if (typeof value.seed === 'number') normalized.seed = value.seed;

  normalized.versionNonce =
    Number.isInteger(value.versionNonce) && (value.versionNonce as number) >= 0
      ? (value.versionNonce as number)
      : contentNonce(normalized);

  if (type === 'line' || type === 'arrow' || type === 'freedraw' || type === 'path') {
    if (!points) return null;
    normalized.points = points;
  }
  if (type === 'arrow' || type === 'line') {
    if (
      value.arrowStyle === 'curved' ||
      value.arrowStyle === 'elbow' ||
      value.arrowStyle === 'straight'
    ) {
      normalized.arrowStyle = value.arrowStyle;
    } else if (value.elbowed === true) {
      normalized.arrowStyle = 'elbow';
    }
    if (isJsonRecord(value.arrowHeads)) normalized.arrowHeads = value.arrowHeads;
    else if (typeof value.startArrowhead === 'string' || typeof value.endArrowhead === 'string') {
      normalized.arrowHeads = {
        ...(typeof value.startArrowhead === 'string' ? { start: value.startArrowhead } : {}),
        ...(typeof value.endArrowhead === 'string' ? { end: value.endArrowhead } : {}),
      };
    }
    const startBinding = normalizeBinding(value.startBinding);
    const endBinding = normalizeBinding(value.endBinding);
    if (startBinding) normalized.startBinding = startBinding;
    if (endBinding) normalized.endBinding = endBinding;
  }
  if (type === 'text') {
    normalized.text = typeof value.text === 'string' ? value.text : '';
    normalized.originalText =
      typeof value.originalText === 'string' ? value.originalText : normalized.text;
    normalized.fontSize = Math.max(1, finiteNumber(value.fontSize, 20));
    normalized.fontFamily = typeof value.fontFamily === 'string' ? value.fontFamily : 'Caveat';
    normalized.textAlign =
      value.textAlign === 'center' || value.textAlign === 'right' ? value.textAlign : 'left';
    normalized.verticalAlign =
      value.verticalAlign === 'top' || value.verticalAlign === 'bottom'
        ? value.verticalAlign
        : 'middle';
    if (typeof value.containerId === 'string') normalized.containerId = value.containerId;
  }
  if (type === 'image') {
    if (isJsonRecord(value.crop)) {
      const { x, y, width, height } = value.crop;
      if (
        typeof x === 'number' &&
        typeof y === 'number' &&
        typeof width === 'number' &&
        typeof height === 'number' &&
        x >= 0 &&
        y >= 0 &&
        width > 0 &&
        height > 0 &&
        x + width <= 1.000001 &&
        y + height <= 1.000001
      ) {
        normalized.crop = { x, y, width, height };
      }
    }
    const fileId = typeof value.fileId === 'string' ? value.fileId : null;
    const file = fileId && isJsonRecord(files[fileId]) ? files[fileId] : null;
    const src =
      typeof value.src === 'string'
        ? value.src
        : typeof value.dataUrl === 'string'
          ? value.dataUrl
          : typeof value.dataURL === 'string'
            ? value.dataURL
            : file && typeof file.dataURL === 'string'
              ? file.dataURL
              : file && typeof file.dataUrl === 'string'
                ? file.dataUrl
                : undefined;
    if (src && isSafeImageSource(src)) {
      normalized.src = src;
      if (!normalized.dataUrl && src.startsWith('data:')) normalized.dataUrl = src;
    } else {
      return null;
    }
  }
  if (type === 'embed') {
    const url =
      typeof value.url === 'string' ? value.url : typeof value.link === 'string' ? value.link : '';
    if (!url || !isSafeHttpUrl(url)) return null;
    normalized.url = url;
    if (typeof value.title === 'string') normalized.title = value.title;
  }
  if (type === 'frame' && typeof value.name === 'string') normalized.title = value.name;

  const parsed = ElementSchema.safeParse(normalized);
  return parsed.success ? (parsed.data as DriplElement) : null;
}

export function remapElementReferences(
  element: DriplElement,
  ids: ReadonlyMap<string, string>,
  options: { dropExternal?: boolean; groups?: ReadonlyMap<string, string> } = {}
): DriplElement {
  const next = { ...element } as DriplElement & {
    startBinding?: { elementId: string };
    endBinding?: { elementId: string };
  };
  const remap = (id: unknown, mapping = ids): string | undefined =>
    typeof id === 'string'
      ? (mapping.get(id) ?? (options.dropExternal ? undefined : id))
      : undefined;
  next.groupId = remap(next.groupId, options.groups ?? ids);
  if (next.groupIds)
    next.groupIds = next.groupIds.flatMap(id => {
      const mapped = remap(id, options.groups ?? ids);
      return mapped ? [mapped] : [];
    });
  next.labelId = remap(next.labelId);
  next.containerId = remap(next.containerId);
  next.boundElementId = remap(next.boundElementId);
  const linkedId = internalElementId(next.link);
  if (linkedId && ids.has(linkedId))
    next.link = `#element=${encodeURIComponent(ids.get(linkedId)!)}`;
  else if (linkedId && options.dropExternal) next.link = undefined;
  if ('frameId' in next) next.frameId = remap(next.frameId);

  for (const key of ['startBinding', 'endBinding'] as const) {
    const binding = next[key];
    if (!binding) continue;
    const elementId = remap(binding.elementId);
    next[key] = elementId ? { ...binding, elementId } : undefined;
  }
  if (next.boundElements) {
    next.boundElements = next.boundElements.flatMap(bound => {
      const id = remap(bound.id);
      return id ? [{ ...bound, id }] : [];
    });
  }
  return next;
}
