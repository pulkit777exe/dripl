import { logError } from '@dripl/common';
import { clearRoomDrafts } from '@/lib/collab/roomDraft';

export async function clearBrowserCache(): Promise<void> {
  clearRoomDrafts();
  try {
    await caches.keys().then(keys => Promise.all(keys.map(key => caches.delete(key))));
  } catch (error) {
    logError('Failed to clear service worker caches on sign-out:', error);
  }
}
