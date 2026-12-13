import type { DriplElement, MovedElement } from '@dripl/common';
import type { SceneDelta } from './sceneDelta';

export interface CollabUser {
  userId: string;
  displayName: string;
  color: string;
  x: number;
  y: number;
  updatedAt: number;
}

export interface UseCollaborationOptions {
  onRemoteElements?: (
    added: DriplElement[],
    updated: DriplElement[],
    deleted: string[],
    moved?: MovedElement[]
  ) => void;
  onFullSync?: (elements: DriplElement[]) => void;
  displayName?: string | null;
  shareToken?: string | null;
}

export type SceneDeltaMessage = { type: 'scene-delta' } & Partial<SceneDelta>;

export type ServerMessage =
  | {
      type: 'room-state' | 'sync_room_state';
      elements: DriplElement[];
      users: { userId: string; userName?: string; displayName?: string; color: string }[];
      cursors?: Array<{
        userId: string;
        x: number;
        y: number;
        userName?: string;
        displayName?: string;
        color: string;
      }>;
      yourUserId?: string;
      readOnly?: boolean;
      sceneAck?: boolean;
    }
  | {
      type: 'scene-update';
      subtype: 'init' | 'update';
      elements: DriplElement[];
    }
  | SceneDeltaMessage
  | { type: 'scene-ack'; clientMsgId: string; complete: boolean; delta?: SceneDeltaMessage }
  | {
      type: 'cursor-move' | 'cursor_move';
      userId: string;
      x: number;
      y: number;
      userName?: string;
      displayName?: string;
      color: string;
    }
  | {
      type: 'user_join' | 'user-join';
      userId: string;
      userName?: string;
      displayName?: string;
      color: string;
    }
  | { type: 'user_leave' | 'user-leave'; userId: string }
  | { type: 'element-lock'; elementId: string; userId: string }
  | { type: 'element-unlock'; elementId: string; userId: string }
  | { type: 'viewport-update'; userId: string; panX: number; panY: number; zoom: number }
  | { type: 'pong'; timestamp?: number }
  | { type: 'error'; message: string };

export type ClientMessage =
  | {
      type: 'join';
      roomId: string;
      userId: string;
      displayName: string;
      color: string;
    }
  | { type: 'leave' }
  | {
      type: 'scene-update';
      subtype: 'init' | 'update';
      elements: DriplElement[];
      clientMsgId?: string;
    }
  | {
      type: 'scene-delta';
      added?: DriplElement[];
      updated?: DriplElement[];
      deleted?: string[];
      moved?: MovedElement[];
      clientMsgId?: string;
    }
  | {
      type: 'cursor-move';
      x: number;
      y: number;
      userName: string;
      displayName: string;
      color: string;
    }
  | { type: 'element-lock'; elementId: string }
  | { type: 'element-unlock'; elementId: string }
  | { type: 'element-lock-heartbeat'; elementId: string }
  | { type: 'viewport-update'; panX: number; panY: number; zoom: number }
  | { type: 'follow-user'; targetUserId: string }
  | { type: 'unfollow-user' }
  | { type: 'ping' };

export interface UseCollaborationReturn {
  isConnected: boolean;
  connectionMessage: string;
  collaborators: CollabUser[];
  broadcastElements: (nextElements: DriplElement[]) => void;
  broadcastCursor: (x: number, y: number) => void;
  lockElement: (_elementId: string) => void;
  unlockElement: (_elementId: string) => void;
  heartbeatLockElement: (_elementId: string) => void;
  followUser: (_targetUserId: string) => void;
  unfollowUser: () => void;
  broadcastViewport: (_panX: number, _panY: number, _zoom: number) => void;
  disconnect: () => void;
}
