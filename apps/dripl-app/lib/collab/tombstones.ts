import type { DriplElement } from '@dripl/common';

/** Bounded, in-memory delete markers for the current room. */
export interface TombstoneFilter {
  blocks(element: { id: string; version?: number }): boolean;
}

interface Marker {
  deletedAt: number;
  version?: number;
}

export const DEFAULT_TOMBSTONE_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_TOMBSTONE_MAX_ENTRIES = 1_000;

export class TombstoneStore implements TombstoneFilter {
  private readonly markers = new Map<string, Marker>();

  constructor(
    private readonly ttlMs: number = DEFAULT_TOMBSTONE_TTL_MS,
    private readonly maxEntries: number = DEFAULT_TOMBSTONE_MAX_ENTRIES
  ) {}

  add(idOrIds: string | Iterable<string>, before?: ReadonlyMap<string, DriplElement>): void {
    const ids = typeof idOrIds === 'string' ? [idOrIds] : idOrIds;
    const deletedAt = Date.now();
    for (const id of ids) {
      const previous = this.get(id);
      const element = before?.get(id);
      const version = element
        ? Math.max(previous?.version ?? 0, (element.version ?? 0) + 1)
        : previous?.version;
      this.markers.delete(id);
      this.markers.set(id, { deletedAt, version });
    }

    for (const id of this.markers.keys()) {
      if (this.markers.size <= this.maxEntries) break;
      this.markers.delete(id);
    }
  }

  private get(id: string): Marker | undefined {
    const marker = this.markers.get(id);
    if (marker && Date.now() - marker.deletedAt > this.ttlMs) {
      this.markers.delete(id);
      return undefined;
    }
    return marker;
  }

  has(id: string): boolean {
    return this.get(id) !== undefined;
  }

  blocks(element: { id: string; version?: number }): boolean {
    const marker = this.get(element.id);
    return !!marker && (marker.version === undefined || (element.version ?? 0) <= marker.version);
  }

  /** A new authoritative snapshot establishes which IDs are live. */
  forget(ids: Iterable<string>): void {
    for (const id of ids) this.markers.delete(id);
  }

  clear(): void {
    this.markers.clear();
  }

  get size(): number {
    return this.markers.size;
  }
}

export function createTombstoneStore(
  ttlMs: number = DEFAULT_TOMBSTONE_TTL_MS,
  maxEntries: number = DEFAULT_TOMBSTONE_MAX_ENTRIES
): TombstoneStore {
  return new TombstoneStore(ttlMs, maxEntries);
}
