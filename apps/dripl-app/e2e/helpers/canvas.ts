import { expect, type Page } from '@playwright/test';

export interface PersistedElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  src?: string;
  link?: string;
  text?: string;
  locked?: boolean;
}

export async function openFreshCanvas(page: Page): Promise<void> {
  await page.goto('/login');
  await page.evaluate(async () => {
    localStorage.clear();
    localStorage.setItem(
      'dripl-cookie-consent',
      JSON.stringify({
        accepted: false,
        preferences: { necessary: true, analytics: false, marketing: false },
      })
    );
    localStorage.setItem(
      'dripl:local-canvas',
      JSON.stringify({
        userPreferences: {
          theme: 'light',
          zoom: 1,
          panX: 0,
          panY: 0,
          currentStrokeColor: '#1e1e1e',
          currentBackgroundColor: 'transparent',
          currentStrokeWidth: 2,
          currentRoughness: 1,
          currentStrokeStyle: 'solid',
          currentFillStyle: 'hachure',
          activeTool: 'select',
        },
        elementStates: { elements: [] },
      })
    );
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('dripl-canvas', 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('canvas-rooms')) {
          db.createObjectStore('canvas-rooms', { keyPath: 'roomId' });
        }
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('canvas-rooms', 'readwrite');
        tx.objectStore('canvas-rooms').delete('local-canvas');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  await page.goto('/canvas');
  await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
  await expect(page.locator('canvas').last()).toBeVisible();

  const dismiss = page.getByRole('button', { name: 'Close welcome screen' });
  await expect(dismiss).toBeVisible();
  await dismiss.click();
  await expect(dismiss).toBeHidden();

  await page.waitForTimeout(300);
}

export async function persistedElements(page: Page): Promise<PersistedElement[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('dripl-canvas', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise<{ elements?: unknown[] } | undefined>((resolve, reject) => {
      const tx = db.transaction('canvas-rooms', 'readonly');
      const get = tx.objectStore('canvas-rooms').get('local-canvas');
      get.onsuccess = () => resolve(get.result as { elements?: unknown[] } | undefined);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return (Array.isArray(record?.elements) ? record.elements : []) as never[];
  });
}

export async function expectElementCount(page: Page, count: number): Promise<void> {
  await expect
    .poll(() => persistedElements(page).then(elements => elements.length), {
      timeout: 10_000,
    })
    .toBe(count);
}

export async function canvasBox(page: Page) {
  const canvas = page.locator('canvas').last();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) throw new Error('canvas has no layout box');
  return box;
}

export const toolButton = (page: Page, label: string) =>
  page.getByRole('button', { name: `${label} tool`, exact: true });

export async function selectTool(page: Page, key: string, label: string): Promise<void> {
  await page.keyboard.press(key);
  await expect(toolButton(page, label)).toHaveAttribute('aria-pressed', 'true');
}

export async function drawRectangle(page: Page): Promise<void> {
  await selectTool(page, 'r', 'Rectangle');
  const box = await canvasBox(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx - 80, cy - 60);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 60, { steps: 10 });
  await page.mouse.up();
}
