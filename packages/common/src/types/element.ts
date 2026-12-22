export interface Point {
  x: number;
  y: number;
}

export type ArrowStyle = 'straight' | 'curved' | 'elbow';
export type ArrowheadType = 'triangle' | 'dot' | 'bar' | 'diamond' | 'none';
export type BindingMode = 'inside' | 'orbit';

export type ChartKind = 'bar' | 'line' | 'radar';

export interface ChartData {
  labels: string[];
  series: { name: string; values: number[] }[];
}

export interface ChartOptions {
  title?: string;
  showValues?: boolean;
  palette?: number;
}

export interface ChartDefinition {
  data: ChartData;
  kind: ChartKind;
  options: ChartOptions;
  partCount: number;
}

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

  version?: number;
  versionNonce?: number;
  updated?: number;

  roughness?: number;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  fillStyle?: 'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed' | 'zigzag-line';
  seed?: number;
  angle?: number;
  locked?: boolean;
  groupId?: string;
  /** Group ancestry, innermost first. groupId mirrors the outermost group. */
  groupIds?: string[];
  chartPart?: number;
  chart?: ChartDefinition;
  frameId?: string;
  zIndex?: number;
  fractionalIndex?: string;
  rotation?: number;
  flipHorizontal?: number;
  flipVertical?: number;

  points?: Point[];
  labelId?: string;
  containerId?: string;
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

  boundElements?: Array<{ id: string; type: 'arrow' | 'text' }>;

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
  labelId?: string;
  arrowHeads?: {
    start?: ArrowheadType;
    end?: ArrowheadType;
  };
  arrowStyle?: ArrowStyle;
  startBinding?: NormalizedBinding;
  endBinding?: NormalizedBinding;
}

export interface FreeDrawElement extends ElementBase {
  type: 'freedraw';
  points: Point[];
  brushSize?: number;
  pressureValues?: number[];
  widths?: number[];
}

export interface TextElement extends ElementBase {
  type: 'text';
  text: string;
  originalText?: string;
  fontSize: number;
  fontFamily: string;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  boundElementId?: string;
  containerId?: string;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  src: string;
  /** Visible source rectangle, in fractions of the original image. */
  crop?: { x: number; y: number; width: number; height: number };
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
  cachedPreview?: string;
}

export interface NormalizedBinding {
  elementId: string;
  fixedPoint: Point;
  mode: BindingMode;
}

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
