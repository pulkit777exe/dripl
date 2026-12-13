import { WebSocket } from 'ws';
import type { DriplElement } from '@dripl/common';

export interface UserConnection {
  userId: string;
  displayName: string;
  color: string;
  ws: WebSocket;
  isAlive: boolean;
  revalidate?: () => Promise<boolean>;
}

export interface Cursor {
  x: number;
  y: number;
}

export interface ElementLock {
  userId: string;
  lastHeartbeat: number;
}

export interface UserViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export interface StoredSceneMetadata {
  encryptedPayload?: { iv: string; data: string };
  encryptedAt?: string | null;
  appState?: Record<string, unknown>;
}

export interface Tombstone {
  id: string;
  version: number;
  versionNonce: number;
  deletedAt: number;
}

export interface RoomState {
  roomId: string;
  elements: Map<string, DriplElement>;
  users: Map<string, UserConnection>;
  cursors: Map<string, Cursor>;
  loadedFromDb: boolean;
  loadingPromise?: Promise<Map<string, DriplElement>>;
  saving: boolean;
  recordType?: 'file' | 'canvasRoom';
  lastPersistedUpdatedAt?: Date;
  dirty: boolean;
  tombstones: Map<string, Tombstone>;
  storedMetadata?: StoredSceneMetadata;
  mutationVersion: number;
  recentMsgIds: Set<string>;
  elementLocks: Map<string, ElementLock>;
  following: Map<string, string>;
  viewports: Map<string, UserViewport>;
}
