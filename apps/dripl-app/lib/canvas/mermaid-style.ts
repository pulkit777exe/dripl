export interface MermaidStyle {
  fill?: string;
  stroke?: string;
  color?: string;
  strokeWidth?: number;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  opacity?: number;
}

function color(value: string): string {
  if (/^#[0-9a-f]{3,4}$|^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) return value;
  if (/^[a-z]{1,25}$/i.test(value)) return value;
  if (/^(?:rgb|rgba|hsl|hsla)\([\d.,% +\-/]+\)$/i.test(value)) return value;
  throw new Error('Use a plain CSS color in styling directives.');
}

export function parseMermaidStyle(source: string): MermaidStyle {
  const style: MermaidStyle = {};
  const declarations = source.match(/(?:[^,()\\]+|\\.|\([^()]*\))+/g) ?? [];
  if (!declarations.length) throw new Error('Expected style properties.');
  for (const declaration of declarations) {
    const [rawKey, ...rest] = declaration.split(':');
    const key = rawKey?.trim();
    const value = rest.join(':').trim();
    if (key === 'fill' || key === 'stroke' || key === 'color') {
      style[key] = color(value);
    } else if (key === 'stroke-width') {
      const number = Number(value.replace(/px$/, ''));
      if (!value || !Number.isFinite(number) || number < 0 || number > 20)
        throw new Error('Stroke width must be between 0 and 20.');
      style.strokeWidth = number;
    } else if (key === 'stroke-dasharray') {
      const dash = value.replace(/\\,/g, ' ').trim();
      if (dash === 'none' || dash === '0') style.strokeStyle = 'solid';
      else if (/^\d+(?:\.\d+)?(?:[\s,]+\d+(?:\.\d+)?)*$/.test(dash))
        style.strokeStyle = Number(dash.split(/[\s,]+/)[0]) <= 2 ? 'dotted' : 'dashed';
      else throw new Error('Invalid stroke dash array.');
    } else if (key === 'opacity') {
      const number = Number(value);
      if (!value || !Number.isFinite(number) || number < 0 || number > 1)
        throw new Error('Opacity must be between 0 and 1.');
      style.opacity = number;
    } else {
      throw new Error(`Unsupported style property: ${key}`);
    }
  }
  return style;
}
