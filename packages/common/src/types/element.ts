export interface Point {
  x: number;
  y: number;
}

// Type definitions for arrow system
export type ArrowStyle = 'straight' | 'curved' | 'elbow';
export type ArrowheadType = 'triangle' | 'dot' | 'bar' | 'diamond' | 'none';
export type BindingMode = 'inside' | 'orbit';

export interface ElementBase {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor?: string;
  fillColor?: string;
  backgroundColor?: string;
  strokeWidth?: number;
  opacity?: number;
  isDeleted?: boolean;

  // Version tracking for reconciliation (per TDD)
  version?: number; // Incremented on each update for conflict resolution
  versionNonce?: number; // Unique nonce for version updates
  updated?: number; // Timestamp of last update

  // Rough.js properties for sketchy aesthetic
  roughness?: number; // 0-2, default 1
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  fillStyle?: 'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
  seed?: number; // For consistent randomness across renders
  angle?: number; // Rotation in radians
  locked?: boolean; // Prevent editing
  groupId?: string; // For grouping elements together
  /** ID of the containing frame, independent of the element's group. */
  frameId?: string;
  zIndex?: number; // For element ordering (legacy numeric)
  fractionalIndex?: string; // Fractional index for conflict-free z-ordering
  rotation?: number; // Rotation in degrees
  flipHorizontal?: number; // -1 or 1
  flipVertical?: number; // -1 or 1

  // Common sparse properties across elements
  points?: Point[];
  labelId?: string;
  containerId?: string;
  /** Hyperlink attached to the element. */
  link?: string;
  text?: string;
  src?: string;
  arrowHeads?: { start?: ArrowheadType; end?: ArrowheadType };
  startArrowhead?: string;
  endArrowhead?: string;
  roundness?: null | number | { type: number; value?: number };
  fontSize?: number;
  fontFamily?: string;
  lineHeight?: number;
  autoResize?: boolean;
  padding?: number;
  title?: string;

  /** other elements that are bound to this element */
  boundElements?: Array<{ id: string; type: 'arrow' | 'text' }>;

  // Custom properties for extensions
  [key: string]: unknown;
}

export interface RectangleElement extends ElementBase {
  type: 'rectangle';
}

export interface EllipseElement extends ElementBase {
  type: 'ellipse';
}

export interface DiamondElement extends ElementBase {
  type: 'diamond';
}

export interface LinearElement extends ElementBase {
  type: 'arrow' | 'line';
  points: Point[];
  labelId?: string; // ID of text element used as label
  arrowHeads?: {
    start?: ArrowheadType;
    end?: ArrowheadType;
  };
  arrowStyle?: ArrowStyle; // straight, curved, or elbow routing
  startBinding?: NormalizedBinding;
  endBinding?: NormalizedBinding;
}

export interface FreeDrawElement extends ElementBase {
  type: 'freedraw';
  points: Point[];
  brushSize?: number; // Base brush size
  pressureValues?: number[]; // Pressure values for variable width
  widths?: number[]; // Calculated widths for rendering
}

export interface TextElement extends ElementBase {
  type: 'text';
  text: string;
  originalText?: string;
  fontSize: number;
  fontFamily: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  boundElementId?: string; // ID of element this text is bound to
  containerId?: string; // ID of container element (for labeled arrows)
}

export interface ImageElement extends ElementBase {
  type: 'image';
  src: string;
}

export interface FrameElement extends ElementBase {
  type: 'frame';
  title?: string;
  padding?: number;
}

export interface EmbedElement extends ElementBase {
  type: 'embed';
  url: string;
  title?: string;
  /** Cached preview image data URL for rendering */
  cachedPreview?: string;
}

// Normalized binding model for constraints (Spec §5.3 Binding Constraint System)

export interface NormalizedBinding {
  /** Target element id this binding attaches to. */
  elementId: string;
  /**
   * Fixed point in the element's local, normalized coordinate system.
   * For frames/rects: [0,0] top-left, [1,1] bottom-right.
   * For linear elements: [0,0] is start, [1,0] is end on normalized axis.
   */
  fixedPoint: Point;
  mode: BindingMode;
}

// Base type for all Dripl elements
export type DriplElement =
  | RectangleElement
  | EllipseElement
  | DiamondElement
  | LinearElement
  | FreeDrawElement
  | TextElement
  | ImageElement
  | FrameElement
  | EmbedElement;

// (ShapeDefinition registry and the isDriplElement guard were removed
// 2026-09-27: zero production importers, test-only. Zod parsing via
// DriplElementSchema is the validation path.)
