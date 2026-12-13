import { generateKey, keyToBase64, base64ToKey } from './crypto';

const KEY_PARAM = 'key';

export function appendKeyToUrl(url: string, keyBase64: string): string {
  const urlObj = new URL(url);
  const existingHash = urlObj.hash.slice(1);
  const params = new URLSearchParams(existingHash);
  params.set(KEY_PARAM, keyBase64);
  urlObj.hash = params.toString();
  return urlObj.toString();
}

export function extractKeyFromUrl(url: string): string | null {
  try {
    const urlObj = new URL(url);
    const hash = urlObj.hash.slice(1);
    if (!hash) return null;
    const params = new URLSearchParams(hash);
    return params.get(KEY_PARAM);
  } catch {
    return null;
  }
}

export async function createEncryptedRoomUrl(
  baseUrl: string
): Promise<{ url: string; key: CryptoKey; keyBase64: string }> {
  const key = await generateKey();
  const keyBase64 = await keyToBase64(key);
  const url = appendKeyToUrl(baseUrl, keyBase64);
  return { url, key, keyBase64 };
}

export async function getKeyFromCurrentUrl(): Promise<CryptoKey | null> {
  if (typeof window === 'undefined') return null;
  const keyBase64 = extractKeyFromUrl(window.location.href);
  if (!keyBase64) return null;
  try {
    return await base64ToKey(keyBase64);
  } catch {
    return null;
  }
}
