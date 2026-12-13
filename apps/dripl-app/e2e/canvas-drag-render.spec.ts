import { expect, test, type Page } from '@playwright/test';
import {
  canvasBox,
  drawRectangle,
  expectElementCount,
  openFreshCanvas,
  persistedElements,
} from './helpers/canvas';

interface InkBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
}

async function inkBounds(page: Page): Promise<InkBounds> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-layer="static"]');
    if (!canvas) throw new Error('scene canvas not found');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('scene canvas has no 2D context');
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let y = 0; y < canvas.height; y += 1) {
      const row = y * canvas.width;
      for (let x = 0; x < canvas.width; x += 1) {
        const i = (row + x) * 4;
        if ((data[i + 3] ?? 0) < 40) continue;
        if ((data[i] ?? 255) >= 160 || (data[i + 1] ?? 255) >= 160 || (data[i + 2] ?? 255) >= 160) {
          continue;
        }
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    if (!Number.isFinite(minX)) throw new Error('scene canvas shows no ink to measure');
    return { minX, minY, maxX, maxY, width: canvas.width };
  });
}

function inCssPx(bounds: InkBounds, canvasWidth: number) {
  const scale = canvasWidth / bounds.width;
  return {
    x: bounds.minX * scale,
    y: bounds.minY * scale,
    width: (bounds.maxX - bounds.minX) * scale,
    height: (bounds.maxY - bounds.minY) * scale,
  };
}

test.describe('drag rendering', () => {
  test('renders a dragged rectangle at its new position', async ({ page }) => {
    await openFreshCanvas(page);
    await drawRectangle(page);
    await expectElementCount(page, 1);

    const box = await canvasBox(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const DRAG_X = 80;
    const DRAG_Y = 60;

    const grabX = cx;
    const grabY = cy - 60;

    await page.keyboard.press('Escape');
    const beforeElement = (await persistedElements(page))[0];
    expect(beforeElement).toBeDefined();
    const before = inCssPx(await inkBounds(page), box.width);

    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    await page.mouse.move(grabX + DRAG_X, grabY + DRAG_Y, { steps: 10 });
    await page.mouse.up();

    await expect
      .poll(async () => (await persistedElements(page))[0]?.x, { timeout: 10_000 })
      .toBe((beforeElement?.x ?? 0) + DRAG_X);

    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const after = inCssPx(await inkBounds(page), box.width);

    const dx = after.x + after.width / 2 - (before.x + before.width / 2);
    const dy = after.y + after.height / 2 - (before.y + before.height / 2);

    expect(Math.abs(dx - DRAG_X)).toBeLessThanOrEqual(15);
    expect(Math.abs(dy - DRAG_Y)).toBeLessThanOrEqual(15);

    expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(15);
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(15);
  });
});
