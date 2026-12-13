import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { logWarn } from '../logging';
import {
  compareElementFreshness,
  compareFractionalIndex,
  shouldAcceptElement,
  type VersionedElement,
} from '../reconciliation';

const PROPERTY_SEED = 0x5eed_1234;
const PROPERTY_RUNS = 1_000;

const CONVERGENCE_RUNS = 2_000;
const CONVERGENCE_SEED = 0xc0ffee;

const report = (line: string): void => {
  logWarn(`[reconciliation] ${line}`);
};

const payload = (
  version: number | undefined,
  versionNonce: number | undefined,
  marker = 'red'
): VersionedElement & { readonly marker: string } => {
  const element: { version?: number; versionNonce?: number; marker: string } = { marker };
  if (version !== undefined) element.version = version;
  if (versionNonce !== undefined) element.versionNonce = versionNonce;
  return element;
};

const hasNoVersionMetadata = (element: VersionedElement): boolean =>
  element.version === undefined && element.versionNonce === undefined;

const versionedArb: fc.Arbitrary<VersionedElement> = fc
  .record({
    version: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 8 })),
    versionNonce: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 8 })),
  })
  .map(({ version, versionNonce }) => payload(version, versionNonce));

const metadataFreeArb: fc.Arbitrary<VersionedElement> = fc.constantFrom(
  payload(undefined, undefined),
  payload(undefined, undefined, 'blue')
);

const halfVersionedArb: fc.Arbitrary<VersionedElement> = fc.oneof(
  fc
    .record({ version: fc.integer({ min: 0, max: 8 }), versionNonce: fc.constant(0) })
    .map(({ version }) => payload(version, undefined)),
  fc
    .record({ version: fc.constant(0), versionNonce: fc.integer({ min: 0, max: 8 }) })
    .map(({ versionNonce }) => payload(undefined, versionNonce)),
  fc.constant(payload(undefined, 0))
);

const versionedOrLegacyArb: fc.Arbitrary<VersionedElement> = fc.oneof(
  versionedArb,
  metadataFreeArb,
  halfVersionedArb
);

const fractionalIndexArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(''),
  fc.constantFrom('a0', 'a1', 'A0', 'Zz', 'a', '0', 'a10'),
  fc.string({ minLength: 1, maxLength: 3 })
);

const sign = (value: number): number => Math.sign(value);

const antisymmetryBreaks = (forward: number, reverse: number): boolean =>
  sign(forward) + sign(reverse) !== 0;

const beats = (a: VersionedElement, b: VersionedElement): boolean =>
  compareElementFreshness(a, b) > 0;

describe('compareElementFreshness is a strict total order', () => {
  it('is antisymmetric: f(x, y) === -f(y, x)', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, versionedOrLegacyArb, (x, y) => {
        expect(
          antisymmetryBreaks(compareElementFreshness(x, y), compareElementFreshness(y, x))
        ).toBe(false);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('is irreflexive: f(x, x) === 0', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, x => {
        expect(compareElementFreshness(x, x)).toBe(0);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('is transitive over "beats": x>y and y>z implies x>z', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, versionedOrLegacyArb, versionedOrLegacyArb, (x, y, z) => {
        if (!beats(x, y)) return true;
        if (!beats(y, z)) return true;
        expect(beats(x, z)).toBe(true);
        expect(compareElementFreshness(x, z)).toBeGreaterThan(0);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('never reports a tie for two elements that differ in their freshness key', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, versionedOrLegacyArb, (x, y) => {
        const sameKey =
          (x.version ?? 0) === (y.version ?? 0) && (x.versionNonce ?? 0) === (y.versionNonce ?? 0);
        expect(compareElementFreshness(x, y) === 0).toBe(sameKey);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });
});

const admitsByContract = (incoming: VersionedElement, existing: VersionedElement): boolean =>
  hasNoVersionMetadata(incoming) && hasNoVersionMetadata(existing)
    ? true
    : compareElementFreshness(incoming, existing) > 0;

describe('shouldAcceptElement admits strictly-fresher incoming elements only', () => {
  it('matches the stated contract for every pair, including metadata-free pairs', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, versionedOrLegacyArb, (incoming, existing) => {
        expect(shouldAcceptElement(incoming, existing)).toBe(admitsByContract(incoming, existing));
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('accepts into an empty slot unconditionally', () => {
    fc.assert(
      fc.property(versionedOrLegacyArb, incoming => {
        expect(shouldAcceptElement(incoming, undefined)).toBe(true);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('never admits both directions when both sides carry a version', () => {
    fc.assert(
      fc.property(versionedArb, versionedArb, (x, y) => {
        expect(shouldAcceptElement(x, y) && shouldAcceptElement(y, x)).toBe(false);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('admits both directions for two metadata-free payloads — the pinned exception', () => {
    fc.assert(
      fc.property(metadataFreeArb, metadataFreeArb, (x, y) => {
        expect(hasNoVersionMetadata(x) && hasNoVersionMetadata(y)).toBe(true);
        expect(shouldAcceptElement(x, y)).toBe(true);
        expect(shouldAcceptElement(y, x)).toBe(true);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });
});

describe('compareFractionalIndex is a valid comparator', () => {
  it('is antisymmetric and irreflexive over generated keys', () => {
    fc.assert(
      fc.property(fractionalIndexArb, fractionalIndexArb, (x, y) => {
        expect(antisymmetryBreaks(compareFractionalIndex(x, y), compareFractionalIndex(y, x))).toBe(
          false
        );
        expect(compareFractionalIndex(x, x)).toBe(0);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('orders by the relation, not by plain lexicographic order, when a key is empty', () => {
    fc.assert(
      fc.property(fractionalIndexArb, fractionalIndexArb, fractionalIndexArb, (x, y, z) => {
        const indexBeats = (a: string | undefined, b: string | undefined): boolean =>
          compareFractionalIndex(a, b) > 0;
        if (!indexBeats(x, y)) return true;
        if (!indexBeats(y, z)) return true;
        expect(indexBeats(x, z)).toBe(true);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('produces the same total order as a reference sort over a generated set', () => {
    fc.assert(
      fc.property(fc.array(fractionalIndexArb, { minLength: 2, maxLength: 12 }), keys => {
        const viaComparator = [...keys].sort(compareFractionalIndex);
        const viaReference = [...keys].sort((a, b) => {
          const ak = a ?? '';
          const bk = b ?? '';
          if (ak === bk) return 0;
          if (ak === '') return -1;
          if (bk === '') return 1;
          return ak < bk ? -1 : 1;
        });
        expect(viaComparator).toEqual(viaReference);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });

  it('is order-independent: the same key set sorts to the same sequence', () => {
    fc.assert(
      fc.property(fc.array(fractionalIndexArb, { minLength: 2, maxLength: 12 }), keys => {
        const forward = [...keys].sort(compareFractionalIndex);
        const reversed = [...keys].reverse().sort(compareFractionalIndex);
        expect(forward).toEqual(reversed);
        return true;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS }
    );
  });
});

interface Update {
  readonly id: string;
  readonly element: VersionedElement & { readonly marker: string };
}

type Replica = Map<string, Update['element']>;

const applyTo = (replica: Replica, update: Update): void => {
  const existing = replica.get(update.id);
  if (!shouldAcceptElement(update.element, existing)) return;
  replica.set(update.id, update.element);
};

const render = (replica: Replica): string =>
  JSON.stringify([...replica.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

const replayInOrder = (updates: readonly Update[], order: readonly number[]): string => {
  const replica: Replica = new Map();
  for (const index of order) applyTo(replica, updates[index] as Update);
  return render(replica);
};

const allOrders = (length: number): number[][] => {
  const base = Array.from({ length }, (_unused, i) => i);
  const orders: number[][] = [];
  const walk = (index: number): void => {
    if (index === length) {
      orders.push([...base]);
      return;
    }
    for (let i = index; i < length; i += 1) {
      const held = base[index] as number;
      base[index] = base[i] as number;
      base[i] = held;
      walk(index + 1);
      const restore = base[index] as number;
      base[index] = base[i] as number;
      base[i] = restore;
    }
  };
  walk(0);
  return orders;
};

const convergenceFreshnessArb: fc.Arbitrary<readonly [number | undefined, number | undefined]> =
  fc.oneof(
    fc.constant<readonly [undefined, undefined]>([undefined, undefined]),
    fc.constant<readonly [undefined, number]>([undefined, 0]),
    fc.tuple(
      fc.option(fc.integer({ min: 0, max: 6 }), { nil: undefined }),
      fc.option(fc.integer({ min: 0, max: 6 }), { nil: undefined })
    )
  );

const updateArb: fc.Arbitrary<Update> = fc
  .record({
    id: fc.constantFrom('shape-a', 'label-a', 'shape-b', 'label-b'),
    freshness: convergenceFreshnessArb,
    marker: fc.constantFrom('red', 'blue', 'green', 'bold', 'italic'),
  })
  .map(({ id, freshness, marker }) => ({
    id,
    element: payload(freshness[0], freshness[1], marker),
  }));

type FreshnessKey = readonly [number, number];

const keyOf = (element: VersionedElement): FreshnessKey => [
  element.version ?? 0,
  -(element.versionNonce ?? 0),
];

const keyGreater = (a: FreshnessKey, b: FreshnessKey): boolean =>
  a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

const keyEqual = (a: FreshnessKey, b: FreshnessKey): boolean => a[0] === b[0] && a[1] === b[1];

const payloadOf = (update: Update): string => JSON.stringify(update.element);

const BOUND_PAIRS = [
  ['shape-a', 'label-a'],
  ['shape-b', 'label-b'],
] as const;

interface Tally {
  cases: number;
  sameElementConflicts: number;
  relatedPairCases: number;
  legacyPayloadCases: number;
  maxKeyTieCases: number;
  distinctStates: number;
  replays: number;
}

const newTally = (): Tally => ({
  cases: 0,
  sameElementConflicts: 0,
  relatedPairCases: 0,
  legacyPayloadCases: 0,
  maxKeyTieCases: 0,
  distinctStates: 0,
  replays: 0,
});

const predictedStateCount = (updates: readonly Update[]): number => {
  const byId = new Map<string, { max: FreshnessKey; tied: Set<string> }>();
  for (const update of updates) {
    const key = keyOf(update.element);
    const current = byId.get(update.id);
    if (!current) {
      byId.set(update.id, { max: key, tied: new Set([payloadOf(update)]) });
      continue;
    }
    if (keyGreater(key, current.max)) {
      current.max = key;
      current.tied.clear();
      current.tied.add(payloadOf(update));
    } else if (keyEqual(key, current.max)) {
      current.tied.add(payloadOf(update));
    }
  }
  let states = 1;
  for (const { tied } of byId.values()) states *= tied.size;
  return states;
};

describe('convergence characterisation', () => {
  it('produces exactly ∏(distinct payloads at each id max key) states over every ordering', () => {
    const tally = newTally();

    fc.assert(
      fc.property(fc.array(updateArb, { minLength: 1, maxLength: 6 }), updates => {
        tally.cases += 1;
        const orders = allOrders(updates.length);
        tally.replays += orders.length;

        const ids = new Set(updates.map(update => update.id));
        if (ids.size < updates.length) tally.sameElementConflicts += 1;
        if (BOUND_PAIRS.some(([a, b]) => ids.has(a) && ids.has(b))) tally.relatedPairCases += 1;
        if (updates.some(update => hasNoVersionMetadata(update.element))) {
          tally.legacyPayloadCases += 1;
        }

        const states = new Set(orders.map(order => replayInOrder(updates, order)));
        tally.distinctStates += states.size;
        const predicted = predictedStateCount(updates);
        if (predicted !== 1) tally.maxKeyTieCases += 1;
        if (predicted !== states.size) {
          throw new Error(
            `predicted ${predicted} distinct states, observed ${states.size}\n` +
              `updates=${JSON.stringify(updates)}\n` +
              `states=${JSON.stringify([...states])}`
          );
        }
        return true;
      }),
      { seed: CONVERGENCE_SEED, numRuns: CONVERGENCE_RUNS }
    );

    report(
      `convergence cases=${tally.cases} replays=${tally.replays} ` +
        `distinctStates=${tally.distinctStates} maxKeyTieCases=${tally.maxKeyTieCases} ` +
        `sameElementConflicts=${tally.sameElementConflicts} ` +
        `relatedPairCases=${tally.relatedPairCases} legacyPayloadCases=${tally.legacyPayloadCases} ` +
        `seed=${CONVERGENCE_SEED} numRuns=${CONVERGENCE_RUNS}`
    );
    expect(tally.cases).toBe(CONVERGENCE_RUNS);
  }, 30_000);

  it('converges on one state whenever no id ties two distinct payloads at its max key', () => {
    let cases = 0;
    let orderings = 0;

    fc.assert(
      fc.property(
        fc
          .array(updateArb, { minLength: 1, maxLength: 6 })
          .filter(updates => predictedStateCount(updates) === 1),
        updates => {
          cases += 1;
          const orders = allOrders(updates.length);
          orderings += orders.length;
          const states = new Set(orders.map(order => replayInOrder(updates, order)));
          if (states.size !== 1) {
            throw new Error(
              `expected 1 distinct state, observed ${states.size}\n` +
                `updates=${JSON.stringify(updates)}\n` +
                `states=${JSON.stringify([...states])}`
            );
          }
          return true;
        }
      ),
      { seed: CONVERGENCE_SEED, numRuns: CONVERGENCE_RUNS }
    );

    report(
      `convergence/unique-max cases=${cases} orderings=${orderings} ` +
        `seed=${CONVERGENCE_SEED} numRuns=${CONVERGENCE_RUNS}`
    );
    expect(cases).toBe(CONVERGENCE_RUNS);
  });
});

describe('KNOWN LIMIT (characterisation): two payloads under one freshness key diverge', () => {
  it('the winner is decided by arrival order, not by the update set', () => {
    const red: Update = { id: 'e', element: payload(5, 3, 'red') };
    const green: Update = { id: 'e', element: payload(5, 3, 'green') };

    const redFirst = replayInOrder([red, green], [0, 1]);
    const greenFirst = replayInOrder([red, green], [1, 0]);
    expect(redFirst).toContain('"red"');
    expect(greenFirst).toContain('"green"');
    expect(redFirst).not.toBe(greenFirst);
  });

  it('the same shape arises from two metadata-free payloads, via the interop escape', () => {
    const red: Update = { id: 'e', element: payload(undefined, undefined, 'red') };
    const blue: Update = { id: 'e', element: payload(undefined, undefined, 'blue') };

    expect(shouldAcceptElement(red.element, blue.element)).toBe(true);
    expect(shouldAcceptElement(blue.element, red.element)).toBe(true);
    expect(replayInOrder([red, blue], [0, 1])).not.toBe(replayInOrder([red, blue], [1, 0]));
  });

  it('a tie below the maximum is harmless — the maximum is still unique', () => {
    const low1: Update = { id: 'e', element: payload(1, 1, 'red') };
    const low2: Update = { id: 'e', element: payload(1, 1, 'blue') };
    const top: Update = { id: 'e', element: payload(2, 0, 'green') };
    const updates = [low1, low2, top];

    expect(predictedStateCount(updates)).toBe(1);
    const orders = allOrders(updates.length);
    expect(new Set(orders.map(order => replayInOrder(updates, order))).size).toBe(1);
  });

  it('a stale payload cannot overtake a strictly fresher one, whatever the order', () => {
    const stale: Update = { id: 'e', element: payload(1, 0, 'red') };
    const fresh: Update = { id: 'e', element: payload(9, 0, 'green') };
    for (const order of allOrders(2)) {
      expect(replayInOrder([stale, fresh], order)).toContain('"green"');
    }
  });
});

describe('documented design limits (asserted, not aspirational)', () => {
  it('discards one of two concurrent edits to the same element (last-writer-wins)', () => {
    const a: Update = { id: 'shape-a', element: payload(4, 7, 'red') };
    const b: Update = { id: 'shape-a', element: payload(4, 3, 'blue') };
    expect(shouldAcceptElement(b.element, a.element)).toBe(true);
    expect(shouldAcceptElement(a.element, b.element)).toBe(false);
  });

  it('can tear a multi-element relationship (no cross-element atomicity)', () => {
    const staleShape: Update = { id: 'shape-a', element: payload(1, 1, 'green') };
    const labelEdit: Update = { id: 'label-a', element: payload(2, 1, 'blue') };
    const shapeMove: Update = { id: 'shape-a', element: payload(9, 1, 'red') };

    expect(shouldAcceptElement(labelEdit.element, undefined)).toBe(true);
    const torn = replayInOrder([staleShape, labelEdit, shapeMove], [0, 1, 2]);
    expect(torn).toContain('shape-a');
    expect(torn).toContain('label-a');
  });
});
