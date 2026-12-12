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

/**
 * Request authorization with the app session, then send the image directly
 * to the image server so the app host never has to proxy the binary body.
 */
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
    // `message` first, `error` second, exactly as `lib/api.ts`'s `parseError`
    // does. The server's `sendError` puts a machine CODE in `error`
    // ('PAYLOAD_TOO_LARGE') and the human sentence in `message` ('Image too
    // large. Maximum size is 10MB.'), so preferring `error` showed users a
    // status code where the server meant to show a sentence.
    throw new Error(error.message ?? error.error ?? `Upload failed: ${res.status}`);
  }

  return res.json() as Promise<ImageUploadResult>;
}

/**
 * Get the URL for an image by ID.
 */
export function getImageUrl(imageId: string): string {
  return `${API_BASE}/images/${encodeURIComponent(imageId)}`;
}

/**
 * Fetch an image as a blob.
 */
export async function fetchImageBlob(imageId: string): Promise<Blob> {
  const res = await fetch(getImageUrl(imageId), { credentials: 'omit' });
  if (!res.ok) {
    throw new Error(`Failed to fetch image: ${res.status}`);
  }
  return res.blob();
}
