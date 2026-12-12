import { DriplElementSchema, MAX_SCENE_ELEMENTS, type DriplElement } from '@dripl/common';
import { shouldAcceptElement } from '@dripl/common/reconciliation';
import { z } from 'zod';
import { isSameVersion } from './sceneDelta';

const DRAFT_PREFIX = 'dripl:room-draft:v1:';
const MAX_DRAFT_CHARS = 256 * 1024;
const MAX_DRAFTS = 4;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
let roomDraftGeneration = 0;

export function getRoomDraftGeneration(): number {
  return roomDraftGeneration;
}

export function clearRoomDrafts(): void {
  // Existing collaboration hooks may still receive messages or unmount after sign-out.
  roomDraftGeneration++;
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(DRAFT_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Keep signing out if the browser blocks access to storage.
  }
}

export interface RoomDraftScope {
  roomId: string;
  userId: string;
}

interface RoomEdit {
  id: string;
  before: DriplElement | null;
  after: DriplElement | null;
  // An outstanding batch may already be visible on the server even when its ACK was lost.
  submitted?: DriplElement | null;
}

const roomDraftSchema = z.object({
  savedAt: z.number().finite().nonnegative(),
  edits: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        before: DriplElementSchema.nullable(),
        after: DriplElementSchema.nullable(),
        submitted: DriplElementSchema.nullable().optional(),
      })
    )
    .max(MAX_SCENE_ELEMENTS * 2),
});

function storageKey({ roomId, userId }: RoomDraftScope): string {
  return DRAFT_PREFIX + JSON.stringify([roomId, userId]);
}

function unchanged(a: DriplElement | null, b: DriplElement | null): boolean {
  return (
    a === b || (!!a && !!b && (isSameVersion(a, b) || JSON.stringify(a) === JSON.stringify(b)))
  );
}

function collectEdits(
  baseline: DriplElement[],
  desired: DriplElement[],
  inFlight?: DriplElement[]
): RoomEdit[] {
  const before = new Map(baseline.map(element => [element.id, element]));
  const after = new Map(desired.map(element => [element.id, element]));
  const submitted =
    inFlight === desired
      ? after
      : inFlight && new Map(inFlight.map(element => [element.id, element]));
  const ids = new Set(before.keys());
  for (const id of after.keys()) ids.add(id);
  if (submitted && submitted !== after) {
    for (const id of submitted.keys()) ids.add(id);
  }
  const edits: RoomEdit[] = [];

  for (const id of ids) {
    const previous = before.get(id) ?? null;
    const next = after.get(id) ?? null;
    const sent = submitted ? (submitted.get(id) ?? null) : previous;
    const changedInFlight = !unchanged(previous, sent);
    if (unchanged(previous, next) && unchanged(sent, next)) continue;
    edits.push({
      id,
      before: previous,
      after: next,
      ...(changedInFlight ? { submitted: sent } : {}),
    });
  }

  return edits;
}

// Session storage is tab-scoped and best-effort. Keep the latest few room drafts
// without copying the full scene or changing what a server acknowledgement means.
export function saveRoomDraft(
  scope: RoomDraftScope,
  baseline: DriplElement[],
  desired: DriplElement[] | null,
  inFlight?: DriplElement[]
): void {
  const key = storageKey(scope);
  try {
    const edits = desired ? collectEdits(baseline, desired, inFlight) : [];
    if (!edits.length) {
      sessionStorage.removeItem(key);
      return;
    }

    const now = Date.now();
    const serialized = JSON.stringify({ savedAt: now, edits });
    if (serialized.length > MAX_DRAFT_CHARS || edits.length > MAX_SCENE_ELEMENTS * 2) {
      // An obsolete recovery copy could undo a more recent local change.
      sessionStorage.removeItem(key);
      return;
    }

    if (sessionStorage.getItem(key) === null) {
      const siblings = Object.keys(sessionStorage)
        .filter(entry => entry.startsWith(DRAFT_PREFIX))
        .map(entry => {
          let savedAt = 0;
          try {
            const draft = JSON.parse(sessionStorage.getItem(entry) ?? '{}') as {
              savedAt?: unknown;
            };
            if (typeof draft.savedAt === 'number') savedAt = draft.savedAt;
          } catch {
            // A corrupt draft is an eviction candidate.
          }
          return { entry, savedAt };
        })
        .sort((a, b) => b.savedAt - a.savedAt);
      for (const [index, sibling] of siblings.entries()) {
        if (index >= MAX_DRAFTS - 1 || now - sibling.savedAt > DRAFT_TTL_MS) {
          sessionStorage.removeItem(sibling.entry);
        }
      }
    }
    sessionStorage.setItem(key, serialized);
  } catch {
    // Storage can be disabled or full. Never let recovery break the live editor,
    // or leave an older draft that would misrepresent the current local intent.
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage is unavailable.
    }
  }
}

export function recoverRoomDraft(
  scope: RoomDraftScope,
  server: DriplElement[]
): DriplElement[] | null | undefined {
  const key = storageKey(scope);
  try {
    const stored = sessionStorage.getItem(key);
    if (!stored) return undefined;
    const parsed =
      stored.length <= MAX_DRAFT_CHARS ? roomDraftSchema.safeParse(JSON.parse(stored)) : null;
    const now = Date.now();
    if (!parsed?.success || parsed.data.savedAt > now || now - parsed.data.savedAt > DRAFT_TTL_MS) {
      sessionStorage.removeItem(key);
      return undefined;
    }

    const next = new Map(server.map(element => [element.id, element]));
    const seen = new Set<string>();
    let changed = false;
    for (const edit of parsed.data.edits) {
      const { id, before, after, submitted } = edit;
      if (
        seen.has(id) ||
        [before, after, submitted].some(element => element && element.id !== id)
      ) {
        sessionStorage.removeItem(key);
        return undefined;
      }
      seen.add(id);

      const current = next.get(id);
      const normalized = current && DriplElementSchema.safeParse(current);
      if (normalized && !normalized.success) continue;
      const baseline = JSON.stringify(normalized ? normalized.data : null);
      if (
        baseline === JSON.stringify(after) ||
        (baseline !== JSON.stringify(before) && baseline !== JSON.stringify(submitted))
      ) {
        continue;
      }

      if (after) {
        // Never revive a previously confirmed element removed by another editor.
        if (
          (!current && (before || next.size >= MAX_SCENE_ELEMENTS)) ||
          !shouldAcceptElement(after, current)
        ) {
          continue;
        }
        next.set(id, after as DriplElement);
      } else {
        next.delete(id);
      }
      changed = true;
    }
    return changed ? [...next.values()] : null;
  } catch {
    return undefined;
  }
}
