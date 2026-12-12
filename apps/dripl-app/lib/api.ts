import type { FileSummary, FolderSummary, Page, RoomSummary } from '@dripl/common';

// Shared contract DTOs — single source of truth in @dripl/common/contract.ts.
// Re-exported here so existing `@/lib/api` type imports keep working.
// Page is the forward-path pagination envelope (uniform envelope adoption is
// a follow-up; current list methods keep their wire shapes below).
export type { FileSummary, FolderSummary, Page, RoomSummary };

export const BROWSER_API_BASE = '/api/backend';

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

export interface FileDetails extends FileSummary {
  shareToken: string | null;
  sharePermission: 'view' | 'edit' | null;
  shareExpiresAt: string | null;
  content: unknown[];
  encryptedPayload: { iv: string; data: string } | null;
}

export interface ShareCreateResponse {
  token: string;
  permission: 'view' | 'edit';
  expiresAt: string | null;
  shareUrl: string;
}

export interface SharedFileResponse {
  file: {
    id: string;
    name: string;
    updatedAt: string;
  };
  permission: 'view' | 'edit';
  encryptedPayload: { iv: string; data: string } | null;
  elements: unknown[] | null;
}

export interface SharedFileSummary {
  id: string;
  name: string;
  preview: string | null;
  createdAt: string;
  updatedAt: string;
  userId: string | null;
  sharedAt: string;
  sharedBy: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  } | null;
}

async function parseError(response: Response): Promise<string> {
  try {
    const parsed = (await response.json()) as { message?: string; error?: string };
    return parsed.message ?? parsed.error ?? 'Request failed';
  } catch {
    return 'Request failed';
  }
}

/**
 * Unwrap the uniform `{ data: T }` success envelope. Accepts a raw body too,
 * so routes outside `defineRoute` (auth, images, csrf) keep working without
 * their own branch: anything that is not a plain object carrying `data` is
 * returned as-is.
 */
function unwrapEnvelope<T>(body: unknown): T {
  if (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.prototype.hasOwnProperty.call(body, 'data')
  ) {
    return (body as { data: T }).data;
  }
  return body as T;
}

class ApiClient {
  private csrfToken: string | null = null;
  private csrfTokenPromise: Promise<string> | null = null;

  constructor(private readonly baseUrl: string) {}

  private isSafeMethod(method: string): boolean {
    return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  }

  private async fetchCsrfToken(): Promise<string> {
    const response = await fetch(`${this.baseUrl}/csrf-token`, {
      method: 'GET',
      credentials: 'include',
    });

    if (!response.ok) {
      throw new Error('Failed to initialize security token');
    }

    const payload = (await response.json()) as { token?: string };
    if (!payload.token) {
      throw new Error('Failed to initialize security token');
    }

    this.csrfToken = payload.token;
    return payload.token;
  }

  async getCsrfToken(forceRefresh = false): Promise<string> {
    if (forceRefresh) {
      this.csrfToken = null;
    }

    if (this.csrfToken) {
      return this.csrfToken;
    }

    if (!this.csrfTokenPromise) {
      this.csrfTokenPromise = this.fetchCsrfToken().finally(() => {
        this.csrfTokenPromise = null;
      });
    }

    return this.csrfTokenPromise;
  }

  private async sendRequest(
    path: string,
    init?: RequestInit,
    retryOnCsrfFailure = true,
    targetUrl?: string
  ): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);

    if (init?.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (!this.isSafeMethod(method)) {
      const csrfToken = await this.getCsrfToken();
      headers.set('x-csrf-token', csrfToken);
    }

    const response = await fetch(targetUrl ?? `${this.baseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    });

    if (response.status === 403 && retryOnCsrfFailure && !this.isSafeMethod(method)) {
      const errorMessage = await parseError(response.clone());
      if (errorMessage === 'CSRF token missing' || errorMessage === 'CSRF token invalid') {
        const csrfToken = await this.getCsrfToken(true);
        headers.set('x-csrf-token', csrfToken);
        return fetch(targetUrl ?? `${this.baseUrl}${path}`, {
          ...init,
          credentials: 'include',
          headers,
        });
      }
    }

    return response;
  }

  private async request<T>(path: string, init?: RequestInit, targetUrl?: string): Promise<T> {
    const response = await this.sendRequest(path, init, true, targetUrl);

    if (!response.ok) {
      const error = new Error(await parseError(response)) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const body = (await response.json()) as unknown;
    // Uniform success envelope: `defineRoute` answers `{ data: T }` for 2xx
    // JSON. Unwrapped here so every public method signature stays identical —
    // callers keep receiving the inner body. A raw body (routes outside
    // `defineRoute`: auth, images, csrf) passes through untouched.
    return unwrapEnvelope<T>(body);
  }

  async register(payload: {
    email: string;
    password: string;
    name?: string;
  }): Promise<{ user?: AuthUser; message?: string; pendingVerification?: boolean }> {
    return this.request('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async login(payload: { email: string; password: string }): Promise<{ user: AuthUser }> {
    return this.request<{ user: AuthUser }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify(payload) },
      '/api/auth/login'
    );
  }

  async logout(): Promise<void> {
    await this.request('/auth/logout', { method: 'POST' }, '/api/auth/logout');
  }

  async googleLogin(payload: { token: string }): Promise<{ user: AuthUser }> {
    return this.request<{ user: AuthUser }>(
      '/auth/google',
      { method: 'POST', body: JSON.stringify(payload) },
      '/api/auth/google-login'
    );
  }

  async forgotPassword(payload: { email: string }): Promise<{ ok: boolean }> {
    return this.request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async resetPassword(payload: { token: string; password: string }): Promise<{ ok: boolean }> {
    return this.request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async verifyEmail(payload: { token: string }): Promise<{ message: string }> {
    return this.request('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async resendVerification(payload: { email: string }): Promise<{ ok: boolean }> {
    return this.request('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateProfile(payload: { name?: string; image?: string }): Promise<{ user: AuthUser }> {
    return this.request('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ ok: boolean }> {
    return this.request('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async me(): Promise<{ user: AuthUser }> {
    return this.request('/auth/me');
  }

  async listFiles(params?: {
    search?: string;
    folderId?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    files: FileSummary[];
    total: number;
    page: number;
    limit: number;
    /** Primary forward-paging cursor; null when the page is not full. */
    nextCursor?: string | null;
  }> {
    const searchParams = new URLSearchParams();
    if (params?.search) searchParams.set('search', params.search);
    if (params?.folderId) searchParams.set('folderId', params.folderId);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return this.request(`/files${query ? `?${query}` : ''}`);
  }

  async listSharedFiles(params?: { search?: string; page?: number; limit?: number }): Promise<{
    files: SharedFileSummary[];
    total: number;
    page: number;
    limit: number;
    /** Primary forward-paging cursor; null when the page is not full. */
    nextCursor?: string | null;
  }> {
    const searchParams = new URLSearchParams();
    if (params?.search) searchParams.set('search', params.search);
    if (params?.page) searchParams.set('page', String(params.page));
    if (params?.limit) searchParams.set('limit', String(params.limit));
    const query = searchParams.toString();
    return this.request(`/files/shared${query ? `?${query}` : ''}`);
  }

  async getWsTicket(signal?: AbortSignal): Promise<string> {
    const response = await this.request<{ ticket?: string }>('/auth/ws-ticket', {
      method: 'POST',
      signal,
    });
    if (!response.ticket) throw new Error('Authentication ticket was not returned');
    return response.ticket;
  }

  async getImageUploadGrant(size: number, contentType: string): Promise<string> {
    const response = await this.request<{ grant?: string }>('/images/upload-grant', {
      method: 'POST',
      body: JSON.stringify({ size, contentType }),
    });
    if (typeof response.grant !== 'string' || !response.grant) {
      throw new Error('Image upload authorization was not returned');
    }
    return response.grant;
  }

  async getShareWsTicket(token: string, signal?: AbortSignal): Promise<string> {
    const response = await this.request<{ ticket?: string }>(
      `/share/${encodeURIComponent(token)}/ws-ticket`,
      { method: 'GET', signal }
    );
    if (!response.ticket) throw new Error('Share collaboration ticket was not returned');
    return response.ticket;
  }

  async createFile(payload?: {
    name?: string;
    folderId?: string | null;
    content?: unknown[];
    preview?: string | null;
  }): Promise<{ id: string; name: string }> {
    return this.request('/files', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
  }

  async getFile(fileId: string): Promise<{ file: FileDetails }> {
    return this.request(`/files/${fileId}`);
  }

  async updateFile(
    fileId: string,
    payload: {
      name?: string;
      folderId?: string | null;
      content?: unknown;
      preview?: string | null;
      expectedUpdatedAt?: string;
    },
    options?: { keepalive?: boolean }
  ): Promise<{ file: FileSummary }> {
    return this.request(`/files/${fileId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      // Used by the pagehide/unload flush, where the browser must be allowed to
      // finish the request after the document is gone.
      keepalive: options?.keepalive,
    });
  }

  async deleteFile(fileId: string): Promise<void> {
    await this.request(`/files/${fileId}`, {
      method: 'DELETE',
    });
  }

  async shareFile(
    fileId: string,
    payload: {
      permission: 'view' | 'edit';
      expiresInHours?: number;
      expiresAt?: string;
    }
  ): Promise<ShareCreateResponse> {
    return this.request(`/files/${fileId}/share`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async revokeShare(fileId: string): Promise<void> {
    await this.request(`/files/${fileId}/share`, {
      method: 'DELETE',
    });
  }

  async getSharedFile(token: string): Promise<SharedFileResponse> {
    return this.request(`/share/${encodeURIComponent(token)}`);
  }

  async listFolders(): Promise<{ folders: FolderSummary[] }> {
    return this.request('/folders');
  }

  async createFolder(payload: { name: string; parentId?: string | null }): Promise<{
    folder: FolderSummary;
  }> {
    return this.request('/folders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async updateFolder(
    folderId: string,
    payload: { name?: string; parentId?: string | null }
  ): Promise<{
    folder: FolderSummary;
  }> {
    return this.request(`/folders/${folderId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  async deleteFolder(folderId: string): Promise<void> {
    await this.request(`/folders/${folderId}`, {
      method: 'DELETE',
    });
  }

  async listCanvasRooms(): Promise<{
    rooms: RoomSummary[];
  }> {
    return this.request('/rooms');
  }

  async createCanvasRoom(payload?: {
    name?: string;
    isPublic?: boolean;
    content?: string;
  }): Promise<{
    room: { id: string; slug: string; name: string; isPublic: boolean; content: string };
    /** @deprecated Use room.slug; retained for older callers. */
    roomId: string;
  }> {
    const response = await this.request<{
      room: { id: string; slug: string; name: string; isPublic: boolean; content: string };
    }>('/rooms', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
    return { ...response, roomId: response.room.slug };
  }

  async getCanvasRoom(roomId: string): Promise<{
    room: { id: string; slug: string; name: string; isPublic: boolean; content: string };
  }> {
    return this.request(`/rooms/${roomId}`);
  }

  async updateCanvasRoom(
    roomId: string,
    payload: { name?: string; isPublic?: boolean; content?: string; expectedUpdatedAt?: string }
  ): Promise<{
    room: { id: string; slug: string; name: string; isPublic: boolean; content: string };
  }> {
    return this.request(`/rooms/${roomId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async deleteCanvasRoom(roomId: string): Promise<void> {
    await this.request(`/rooms/${roomId}`, { method: 'DELETE' });
  }

  async getSharedRoom(token: string): Promise<{
    room: { id: string; slug: string; name: string; content: string; isPublic: boolean };
    permission: 'VIEW' | 'EDIT';
    expiresAt: string;
  }> {
    return this.request(`/rooms/share/${encodeURIComponent(token)}`);
  }
}

export const apiClient = new ApiClient(BROWSER_API_BASE);
