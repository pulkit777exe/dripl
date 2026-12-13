import {
  DriplElementSchema,
  MovedElementSchema,
  type DriplElement,
  type MovedElement,
} from '@dripl/common';
import { MAX_ELEMENTS_PER_SCENE } from './rooms';
import { shouldAcceptElement } from '@dripl/common/reconciliation';
import type { RoomState } from './types';
import { isSupersededByTombstone } from './tombstones';


export function toDriplElement(el: unknown): DriplElement {
  const parsed = DriplElementSchema.safeParse(el);
  if (!parsed.success) {
    throw new Error('Invalid element structure');
  }
  return parsed.data as DriplElement;
}

export function acceptElement(room: RoomState, raw: unknown): DriplElement | null {
  let element: DriplElement;
  try {
    element = toDriplElement(raw);
  } catch {
    return null;
  }

  if (isSupersededByTombstone(room, element)) return null;

  const existing = room.elements.get(element.id);
  if (!shouldAcceptElement(element, existing)) return null;

  room.elements.set(element.id, element);
  return element;
}

export function wouldExceedSceneCapacity(room: RoomState, values: unknown[]): boolean {
  const newIds = new Set<string>();
  for (const value of values) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const id = (value as { id?: unknown }).id;
    if (typeof id !== 'string' || room.elements.has(id)) continue;
    newIds.add(id);
  }
  return room.elements.size + newIds.size > MAX_ELEMENTS_PER_SCENE;
}

export function sceneCapacityMessage(): string {
  return `Scene is at capacity (${MAX_ELEMENTS_PER_SCENE} elements max)`;
}

export function acceptValidated(
  room: RoomState,
  values: DriplElement[],
  into: DriplElement[]
): DriplElement[] {
  for (const element of values) {
    if (isSupersededByTombstone(room, element)) {
      continue;
    }
    const existing = room.elements.get(element.id);
    if (existing && !shouldAcceptElement(element, existing)) {
      continue;
    }
    room.elements.set(element.id, element);
    into.push(element);
  }
  return into;
}

export type SingleAcceptResult = 'accepted' | 'capacity' | 'rejected';

export function acceptSingleValidated(room: RoomState, element: DriplElement): SingleAcceptResult {
  const existing = room.elements.get(element.id);
  if (!existing && room.elements.size >= MAX_ELEMENTS_PER_SCENE) return 'capacity';
  if (isSupersededByTombstone(room, element)) return 'rejected';
  if (existing && !shouldAcceptElement(element, existing)) return 'rejected';
  room.elements.set(element.id, element);
  return 'accepted';
}

export function acceptAllParsed(
  room: RoomState,
  values: unknown,
  into: DriplElement[]
): DriplElement[] {
  if (!Array.isArray(values) || wouldExceedSceneCapacity(room, values)) return into;
  for (const raw of values) {
    const element = acceptElement(room, raw);
    if (element) into.push(element);
  }
  return into;
}

export function acceptMovedElements(room: RoomState, moves: unknown): MovedElement[] {
  if (!Array.isArray(moves)) return [];
  const accepted: MovedElement[] = [];
  for (const raw of moves) {
    const parsed = MovedElementSchema.safeParse(raw);
    if (!parsed.success) continue;
    const move = parsed.data;
    if (isSupersededByTombstone(room, move)) continue;
    const existing = room.elements.get(move.id);
    if (!existing) continue;
    const merged: DriplElement = {
      ...existing,
      x: move.x,
      y: move.y,
      version: move.version,
      versionNonce: move.versionNonce,
    };
    if (!shouldAcceptElement(merged, existing)) continue;
    room.elements.set(move.id, merged);
    accepted.push(move);
  }
  return accepted;
}

export function noteClientMsgId(room: RoomState, clientMsgId: string | undefined): boolean {
  if (!clientMsgId) return false;
  if (room.recentMsgIds.has(clientMsgId)) return true;
  room.recentMsgIds.add(clientMsgId);
  if (room.recentMsgIds.size > 500) {
    const first = room.recentMsgIds.values().next().value;
    if (first !== undefined) room.recentMsgIds.delete(first);
  }
  return false;
}


