import { apiClient } from '@/lib/api';

const configuredApiBase = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3002';
const apiBaseWithoutTrailingSlash = configuredApiBase.replace(/\/+$/, '');
const API_BASE = apiBaseWithoutTrailingSlash.endsWith('/api')
  ? apiBaseWithoutTrailingSlash
  : `${apiBaseWithoutTrailingSlash}/api`;

export interface ImageUploadResult {
  id: string;
  url: string;
  size: number;
}

export async function uploadImage(file: File): Promise<ImageUploadResult> {
  const grant = await apiClient.getImageUploadGrant(file.size, file.type);
  const res = await fetch(`${API_BASE}/images/upload`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type,
      Authorization: `Bearer ${grant}`,
    },
    body: file,
    credentials: 'omit',
    redirect: 'error',
  });

  if (!res.ok) {
    const error = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    throw new Error(error.message ?? error.error ?? `Upload failed: ${res.status}`);
  }

  return res.json() as Promise<ImageUploadResult>;
}

export function getImageUrl(imageId: string): string {
  return `${API_BASE}/images/${encodeURIComponent(imageId)}`;
}

export async function fetchImageBlob(imageId: string): Promise<Blob> {
  const res = await fetch(getImageUrl(imageId), { credentials: 'omit' });
  if (!res.ok) {
    throw new Error(`Failed to fetch image: ${res.status}`);
  }
  return res.blob();
}
