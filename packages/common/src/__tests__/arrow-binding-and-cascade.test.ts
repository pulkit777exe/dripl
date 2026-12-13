import { describe, expect, it } from 'vitest';
import { isBindableElement, repairBindings } from '../arrow-binding';
import { collectCascadeDeleteIds } from '../cascade-delete';
import type {
  DriplElement,
  LinearElement,
  NormalizedBinding,
  RectangleElement,
  TextElement,
} from '../types/element';

type RectExtras = { boundElements?: NonNullable<RectangleElement['boundElements']> };
type LinearExtras = {
  labelId?: string;
  startBinding?: NormalizedBinding;
  endBinding?: NormalizedBinding;
};
type TextExtras = { containerId?: string; boundElementId?: string };

function rect(id: string, extras: RectExtras = {}): RectangleElement {
  return { id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10, ...extras };
}

function linear(id: string, extras: LinearExtras = {}): LinearElement {
  return { id, type: 'arrow', x: 0, y: 0, width: 10, height: 10, points: [], ...extras };
}

function text(id: string, extras: TextExtras = {}): TextElement {
  return {
    id,
    type: 'text',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    text: 'label',
    fontSize: 20,
    fontFamily: 'Virgil',
    ...extras,
  };
}

function binding(elementId: string): NormalizedBinding {
  return { elementId, fixedPoint: { x: 0, y: 0 }, mode: 'orbit' };
}

function anyType(type: string, id = 'e'): DriplElement {
  return { ...rect(id), type } as unknown as DriplElement;
}

describe('isBindableElement', () => {
  it.each(['rectangle', 'ellipse', 'diamond', 'image', 'frame'] as const)(
    'treats %s as bindable',
    type => {
      expect(isBindableElement(anyType(type))).toBe(true);
    }
  );

  it.each(['text', 'embed', 'freedraw', 'arrow', 'line'] as const)(
    'treats %s as NOT bindable',
    type => {
      expect(isBindableElement(anyType(type))).toBe(false);
    }
  );
});

describe('collectCascadeDeleteIds', () => {
  it('returns nothing for no seeds, without scanning', () => {
    expect(collectCascadeDeleteIds([], [rect('r')])).toEqual([]);
  });

  it('returns a seed that has no matching element', () => {
    expect(collectCascadeDeleteIds(['ghost'], [rect('r')])).toEqual(['ghost']);
  });

  it('deduplicates seeds', () => {
    expect(collectCascadeDeleteIds(['r', 'r', 'r'], [rect('r')])).toEqual(['r']);
  });

  it('cascades an arrow to its label', () => {
    const ids = collectCascadeDeleteIds(['a'], [linear('a', { labelId: 'lbl' }), text('lbl')]);
    expect(ids).toContain('lbl');
  });

  it('cascades a line to its label, not just an arrow', () => {
    const ids = collectCascadeDeleteIds(
      ['l'],
      [{ ...linear('l', { labelId: 'lbl' }), type: 'line' }, text('lbl')]
    );
    expect(ids).toContain('lbl');
  });

  it('cascades text bound to a deleted container', () => {
    const ids = collectCascadeDeleteIds(['r'], [rect('r'), text('t', { containerId: 'r' })]);
    expect(ids).toContain('t');
  });

  it('leaves text alone when its container survives', () => {
    const ids = collectCascadeDeleteIds(
      ['r'],
      [rect('r'), rect('keep'), text('t', { containerId: 'keep' })]
    );
    expect(ids).not.toContain('t');
  });

  it('follows a multi-level text chain regardless of array order', () => {
    const chain = [text('t', { containerId: 'c' }), text('c', { containerId: 'r' }), rect('r')];
    expect(collectCascadeDeleteIds(['r'], chain).sort()).toEqual(['c', 'r', 't']);

    const reversed = [rect('r'), text('c', { containerId: 'r' }), text('t', { containerId: 'c' })];
    expect(collectCascadeDeleteIds(['r'], reversed).sort()).toEqual(['c', 'r', 't']);
  });

  it('cascades through an arrow label that is itself bound to a deleted shape', () => {
    const ids = collectCascadeDeleteIds(
      ['r'],
      [rect('r'), linear('a', { labelId: 'lbl' }), text('lbl', { containerId: 'r' }), text('a')]
    );
    expect(ids).toContain('lbl');
  });

  it('reaches a fixpoint on a binding cycle instead of looping forever', () => {
    const cycle = [
      text('a', { containerId: 'b' }),
      text('b', { containerId: 'c' }),
      text('c', { containerId: 'a' }),
    ];
    expect(collectCascadeDeleteIds(['a'], cycle).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('repairBindings', () => {
  it('keeps a binding whose target is present', () => {
    const target = binding('r');
    const [arrow] = repairBindings([linear('a', { startBinding: target }), rect('r')]);
    expect(arrow?.startBinding).toEqual(target);
  });

  it('clears a start binding whose target is gone', () => {
    const [arrow] = repairBindings([linear('a', { startBinding: binding('ghost') })]);
    expect(arrow?.startBinding).toBeUndefined();
  });

  it('clears an end binding whose target is gone', () => {
    const [arrow] = repairBindings([linear('a', { endBinding: binding('ghost') })]);
    expect(arrow?.endBinding).toBeUndefined();
  });

  it('clears both bindings independently', () => {
    const [arrow] = repairBindings([
      linear('a', {
        startBinding: binding('ghost'),
        endBinding: binding('r'),
      }),
      rect('r'),
    ]);
    const a = arrow as LinearElement;
    expect(a.startBinding).toBeUndefined();
    expect(a.endBinding).toEqual(binding('r'));
  });

  it('removes stale and duplicate boundElements entries', () => {
    const [r] = repairBindings([
      rect('r', {
        boundElements: [
          { id: 'a', type: 'arrow' },
          { id: 'a', type: 'arrow' },
          { id: 'ghost', type: 'text' },
        ],
      }),
      linear('a', { endBinding: binding('r') }),
    ]);
    expect(r?.boundElements).toEqual([{ id: 'a', type: 'arrow' }]);
  });

  it('leaves an empty boundElements array alone', () => {
    const [r] = repairBindings([rect('r', { boundElements: [] })]);
    expect(r?.boundElements).toEqual([]);
  });

  it('ignores non-linear elements carrying start/end bindings', () => {
    const odd = { ...rect('r'), startBinding: binding('ghost') };
    const [out] = repairBindings([odd as DriplElement]);
    expect(out?.startBinding).toEqual(binding('ghost'));
  });

  it('is idempotent', () => {
    const scene = [
      rect('r', {
        boundElements: [
          { id: 'a', type: 'arrow' },
          { id: 'a', type: 'arrow' },
          { id: 'ghost', type: 'text' },
        ],
      }),
      linear('a', {
        startBinding: binding('ghost'),
        endBinding: binding('r'),
        labelId: 'lbl',
      }),
      text('lbl'),
    ];
    const once = repairBindings(scene);
    const twice = repairBindings(once);
    expect(twice).toEqual(once);
  });

  it('restores a missing reverse reference from a valid endpoint binding', () => {
    const [r, arrow] = repairBindings([rect('r'), linear('a', { startBinding: binding('r') })]);
    expect(arrow?.startBinding).toBeDefined();
    expect(r?.boundElements).toEqual([{ id: 'a', type: 'arrow' }]);
  });
});
