import { describe, expect, it } from 'vitest';
import { CanvasContentSchema, type DriplElement } from '@dripl/common';
import {
  DRIPL_SCENE_TYPE,
  DRIPL_SCENE_VERSION,
  exportToDripl,
  exportToSvg,
  importFromJson,
  parseDriplDocument,
  MAX_IMPORT_ELEMENTS,
} from '@/utils/export';

const rectangle = (id: string) => ({
  id,
  type: 'rectangle' as const,
  x: 10,
  y: 20,
  width: 100,
  height: 60,
});

async function readBlob(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

/** Shared style the open path's schema defaults, so `scene` is canonical. */
const STYLE = {
  angle: 0,
  strokeColor: '#1e1e1e',
  fillColor: 'transparent',
  backgroundColor: 'transparent',
  strokeWidth: 2,
  opacity: 1,
  roughness: 1,
  locked: false,
  version: 3,
  versionNonce: 7,
};

/**
 * One representative element of every type in `ElementTypeSchema`, carrying the
 * Dripl-only fields that used to be stripped by the export's denylist
 * (fractionalIndex, frameId, groupId, containerId, rotation, flips, zIndex, points,
 * arrowHeads, arrowStyle, bindings).
 */
const REPRESENTATIVE_SCENE = [
  {
    ...STYLE,
    id: 'rect-1',
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 120,
    height: 80,
    fractionalIndex: 'a0',
    zIndex: 1,
    groupId: 'group-1',
    frameId: 'frame-1',
    seed: 11,
    strokeStyle: 'dashed',
    fillStyle: 'hachure',
    link: 'https://example.com/rect',
    boundElements: [{ id: 'arrow-1', type: 'arrow' }],
  },
  { ...STYLE, id: 'ellipse-1', type: 'ellipse', x: 200, y: 0, width: 90, height: 90, boundElements: [{ id: 'arrow-1', type: 'arrow' }] },
  { ...STYLE, id: 'diamond-1', type: 'diamond', x: 320, y: 0, width: 60, height: 60 },
  {
    ...STYLE,
    id: 'path-1',
    type: 'path',
    x: 0,
    y: 120,
    width: 100,
    height: 40,
    points: [
      { x: 0, y: 0 },
      { x: 50, y: 40 },
    ],
  },
  {
    ...STYLE,
    id: 'text-1',
    type: 'text',
    x: 140,
    y: 120,
    width: 80,
    height: 24,
    text: 'Login',
    originalText: 'Login',
    fontSize: 20,
    fontFamily: 'Caveat',
    textAlign: 'center',
    verticalAlign: 'middle',
    containerId: 'rect-1',
    boundElementId: 'rect-1',
  },
  {
    ...STYLE,
    id: 'image-1',
    type: 'image',
    x: 240,
    y: 120,
    width: 40,
    height: 40,
    src: 'data:image/png;base64,iVBORw0KGgo=',
    naturalWidth: 40,
    naturalHeight: 40,
  },
  {
    ...STYLE,
    id: 'line-1',
    type: 'line',
    x: 0,
    y: 220,
    width: 100,
    height: 0,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    rotation: 15,
    flipHorizontal: -1,
    flipVertical: 1,
  },
  {
    ...STYLE,
    id: 'arrow-1',
    type: 'arrow',
    x: 0,
    y: 260,
    width: 100,
    height: 20,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 20 },
    ],
    arrowStyle: 'elbow',
    arrowHeads: { start: 'none', end: 'triangle' },
    startBinding: { elementId: 'rect-1', fixedPoint: { x: 0, y: 0 }, mode: 'inside' },
    endBinding: { elementId: 'ellipse-1', fixedPoint: { x: 1, y: 1 }, mode: 'orbit' },
  },
  {
    ...STYLE,
    id: 'freedraw-1',
    type: 'freedraw',
    x: 0,
    y: 320,
    width: 60,
    height: 30,
    points: [
      { x: 0, y: 0 },
      { x: 30, y: 30 },
    ],
    brushSize: 4,
    pressureValues: [0.5, 0.75],
    widths: [3, 5],
  },
  {
    ...STYLE,
    id: 'frame-1',
    type: 'frame',
    x: 0,
    y: 0,
    width: 400,
    height: 400,
    title: 'Flow',
    padding: 12,
    containerId: 'group-1',
  },
  {
    ...STYLE,
    id: 'embed-1',
    type: 'embed',
    x: 320,
    y: 320,
    width: 200,
    height: 120,
    url: 'https://example.com/embed',
    title: 'Docs',
  },
];

describe('scene import/export', () => {
  it('remaps explicit and legacy frame ownership when merging a scene', () => {
    const imported = importFromJson(JSON.stringify({
      elements: [
        { ...STYLE, id: 'explicit', type: 'rectangle', x: 10, y: 10, width: 20, height: 20, frameId: 'frame', groupId: 'original' },
        { ...STYLE, id: 'legacy', type: 'rectangle', x: 30, y: 30, width: 20, height: 20, groupId: 'frame-frame' },
        { ...STYLE, id: 'frame', type: 'frame', x: 0, y: 0, width: 100, height: 100 },
      ],
    }), []);

    const [explicit, legacy, frame] = imported.elements;
    expect(frame?.id).toBeDefined();
    expect(frame?.id).not.toBe('frame');
    expect(explicit).toMatchObject({ frameId: frame?.id, groupId: 'original' });
    expect(legacy?.groupId).toBe(`frame-${frame?.id}`);
  });

  it('exports a native .dripl document envelope', async () => {
    const blob = exportToDripl([rectangle('shape-1') as DriplElement], { zoom: 2 }, 1_700_000);
    const document = JSON.parse(await readBlob(blob)) as {
      version: number;
      type: string;
      exportedAt: number;
      elements: unknown[];
      appState: Record<string, unknown>;
    };

    expect(blob.type).toBe('application/json');
    expect(document).toMatchObject({
      type: DRIPL_SCENE_TYPE,
      version: DRIPL_SCENE_VERSION,
      exportedAt: 1_700_000,
      appState: { zoom: 2 },
    });
    expect(document.elements).toHaveLength(1);
  });

  it('keeps Dripl-only fields verbatim instead of projecting them through a denylist', async () => {
    const blob = exportToDripl(REPRESENTATIVE_SCENE as DriplElement[], { gridEnabled: true }, 1);
    const document = JSON.parse(await readBlob(blob)) as {
      elements: Array<Record<string, unknown>>;
    };
    const byId = new Map(document.elements.map(element => [element.id, element]));

    // The fields the old export had to strip, plus the arrow binding/head
    // mapping it used to translate into foreign names.
    expect(byId.get('rect-1')).toMatchObject({
      fractionalIndex: 'a0',
      zIndex: 1,
      groupId: 'group-1',
      frameId: 'frame-1',
    });
    expect(byId.get('arrow-1')).toMatchObject({
      arrowStyle: 'elbow',
      arrowHeads: { start: 'none', end: 'triangle' },
      startBinding: { elementId: 'rect-1', fixedPoint: { x: 0, y: 0 }, mode: 'inside' },
      endBinding: { elementId: 'ellipse-1', fixedPoint: { x: 1, y: 1 }, mode: 'orbit' },
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 20 },
      ],
    });
    expect(byId.get('text-1')).toMatchObject({
      originalText: 'Login',
      containerId: 'rect-1',
      boundElementId: 'rect-1',
    });
    expect(byId.get('line-1')).toMatchObject({ rotation: 15, flipHorizontal: -1 });
    expect(byId.get('frame-1')).toMatchObject({ title: 'Flow' });
    expect(byId.get('image-1')).toMatchObject({ src: 'data:image/png;base64,iVBORw0KGgo=' });
  });

  it("round-trips an export back through the open path's validation unchanged", async () => {
    const canonical = CanvasContentSchema.parse(REPRESENTATIVE_SCENE) as DriplElement[];
    const blob = exportToDripl(canonical, { zoom: 1.5 }, 1_700_000);
    const document = JSON.parse(await readBlob(blob)) as {
      type: string;
      elements: unknown[];
      appState: Record<string, unknown>;
    };

    // `handleOpenFile` accepts arrays and `{ elements }` envelopes, and runs
    // `CanvasContentSchema.parse(scene.elements)` on the latter.
    expect(document.type).toBe(DRIPL_SCENE_TYPE);
    expect(CanvasContentSchema.parse(document.elements)).toEqual(canonical);
    expect(document.appState).toEqual({ zoom: 1.5 });
  });

  it('imports a native element array and remaps relationships on merge', () => {
    const imported = importFromJson(
      JSON.stringify([
        rectangle('shape-1'),
        {
          id: 'label-1',
          type: 'text',
          x: 20,
          y: 30,
          width: 80,
          height: 20,
          text: 'Login',
          containerId: 'shape-1',
        },
        {
          id: 'arrow-1',
          type: 'arrow',
          x: 110,
          y: 50,
          width: 80,
          height: 0,
          points: [
            { x: 0, y: 0 },
            { x: 80, y: 0 },
          ],
          startBinding: { elementId: 'shape-1', fixedPoint: { x: 0, y: 0 } },
          endBinding: { elementId: 'label-1', fixedPoint: { x: 0, y: 0 } },
        },
      ]),
      [],
      'merge'
    );

    expect(imported.elements).toHaveLength(3);
    const shapeId = imported.elements[0]?.id;
    const labelId = imported.elements[1]?.id;
    const arrow = imported.elements[2];
    expect(shapeId).not.toBe('shape-1');
    expect(labelId).not.toBe('label-1');
    expect(imported.elements[1]?.containerId).toBe(shapeId);
    expect(arrow?.type).toBe('arrow');
    if (arrow?.type === 'arrow') {
      expect(arrow.startBinding?.elementId).toBe(shapeId);
      expect(arrow.endBinding?.elementId).toBe(labelId);
    }
  });

  it('honors custom SVG output dimensions without changing the scene viewBox', async () => {
    const blob = exportToSvg([rectangle('shape-1') as DriplElement], {
      customWidth: 640,
      customHeight: 360,
    });
    const text = await readBlob(blob);

    expect(text).toContain('width="640"');
    expect(text).toContain('height="360"');
    expect(text).toContain('viewBox="-6 4 132 92"');
  });

  it('rejects unsafe embed URLs during import', () => {
    expect(() =>
      importFromJson(
        JSON.stringify([
          {
            id: 'unsafe-embed',
            type: 'embed',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            url: 'javascript:alert(1)',
          },
        ]),
        []
      )
    ).toThrow(/no valid elements/i);
  });

  it('rejects unsafe image data URLs during import', () => {
    expect(() =>
      importFromJson(
        JSON.stringify([
          {
            id: 'unsafe-image',
            type: 'image',
            x: 0,
            y: 0,
            width: 20,
            height: 20,
            src: 'data:image/svg+xml,<svg onload=alert(1)></svg>',
          },
        ]),
        []
      )
    ).toThrow(/no valid elements/i);
  });

  it('rejects files with no valid scene elements', () => {
    expect(() =>
      importFromJson(JSON.stringify({ elements: [{ id: 'bad', type: 'unsupported' }] }), [])
    ).toThrow(/no valid elements/i);
  });
  describe('one reader for .dripl, so the open path and the import path agree', () => {
    // A file with one readable element and one the schema rejects. This is
    // the case that used to diverge: the open path refused it outright while
    // the import path loaded the readable half and reported success.
    const PARTIAL_FILE = JSON.stringify({
      version: 1,
      type: 'dripl-scene',
      elements: [rectangle('good-1'), { id: 'bad-1', type: 'not-a-real-type' }],
    });

    it('flags a partly-readable file instead of reporting it whole', () => {
      const document = parseDriplDocument(PARTIAL_FILE);
      expect(document.partial).toBe(true);
      expect(document.dropped).toBe(1);
      expect(document.elements.map(element => element.id)).toEqual(['good-1']);
    });

    it('rejects a partly-readable file on replace, rather than half-loading it', () => {
      // Replacing means discarding the current scene in exchange for this
      // file. Silently producing a subset of what the user chose to load is
      // the one outcome that must not happen.
      expect(() => importFromJson(PARTIAL_FILE, [], 'replace')).toThrow(/not a complete/i);
    });

    it('still merges a partly-readable file, but reports what it dropped', () => {
      // Merging keeps the user's own scene, so a partial load is useful —
      // provided the user is told, rather than shown a clean success.
      const result = importFromJson(PARTIAL_FILE, [], 'merge');
      expect(result.elements).toHaveLength(1);
      expect(result.partial).toBe(true);
      expect(result.dropped).toBe(1);
    });

    it('does not call a file over the element cap "partial"', () => {
      // Exceeding the documented cap is a limit, not corruption, and counting
      // it as a drop would report damage that did not happen.
      const oversized = JSON.stringify({
        version: 1,
        type: 'dripl-scene',
        elements: Array.from({ length: MAX_IMPORT_ELEMENTS + 5 }, (_, i) =>
          rectangle(`shape-${i}`)
        ),
      });
      const document = parseDriplDocument(oversized);
      expect(document.partial).toBe(false);
      expect(document.dropped).toBe(5);
    });

    it('treats an under-specified arrow binding as a partial read', () => {
      // The realistic version of this bug. `DriplElementSchema` requires
      // `mode` on a binding, but normalisation defaults it when it is absent.
      // Before one reader existed, that made a file written by an older or
      // other build refuse to open while importing "successfully" — the same
      // bytes, two verdicts.
      const missingBindingMode = JSON.stringify([
        rectangle('shape-1'),
        {
          id: 'arrow-1',
          type: 'arrow',
          x: 110,
          y: 50,
          width: 80,
          height: 0,
          points: [
            { x: 0, y: 0 },
            { x: 80, y: 0 },
          ],
          startBinding: { elementId: 'shape-1', fixedPoint: { x: 0, y: 0 } },
        },
      ]);

      // Repaired, not lost: normalisation supplies the missing `mode`, so
      // every element survives. `partial` and `dropped` are deliberately
      // separate signals — a file can need repair while losing nothing, and a
      // merge only has something to report to the user in the latter case.
      const repaired = parseDriplDocument(missingBindingMode);
      expect(repaired.partial).toBe(true);
      expect(repaired.dropped).toBe(0);
      expect(repaired.elements).toHaveLength(2);

      // Still refused on replace: these bytes are not what Dripl writes, so
      // opening them would hand the user a scene Dripl never authored.
      expect(() => importFromJson(missingBindingMode, [], 'replace')).toThrow(/not a complete/i);
      expect(importFromJson(missingBindingMode, [], 'merge').elements).toHaveLength(2);
    });

    it('refuses a file that is not a document at all', () => {
      expect(() => parseDriplDocument(JSON.stringify({ nope: true }))).toThrow(
        /invalid \.dripl file format/i
      );
    });
  });
});

it('opens legacy scenes with null endpoints and exports the detached endpoint without a binding', async () => {
  const legacy = REPRESENTATIVE_SCENE.map(element =>
    element.type === 'arrow' ? { ...element, endBinding: null } : element
  );
  const loaded = parseDriplDocument(JSON.stringify(legacy));
  expect(loaded.partial).toBe(false);
  expect(loaded.elements).toHaveLength(legacy.length);

  const reloaded = parseDriplDocument(await readBlob(exportToDripl(loaded.elements)));
  const arrow = reloaded.elements.find(element => element.type === 'arrow');
  expect(arrow?.endBinding).toBeUndefined();
  expect(arrow?.startBinding).toEqual({ elementId: 'rect-1', fixedPoint: { x: 0, y: 0 }, mode: 'inside' });
  expect(reloaded.elements.find(element => element.id === 'ellipse-1')?.boundElements).toEqual([]);
});
