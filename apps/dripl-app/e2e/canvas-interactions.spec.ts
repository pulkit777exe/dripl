import { expect, test } from '@playwright/test';
import {
  canvasBox,
  drawRectangle,
  expectElementCount,
  openFreshCanvas,
  persistedElements,
  selectTool,
  toolButton,
} from './helpers/canvas';

/**
 * Real-browser coverage for the canvas input path: tool keyboard shortcuts,
 * pointer drawing, Escape cancellation, keyboard deletion and history.
 *
 * The gap these close is the one the audit names: no browser pass ever
 * exercised pointer and keyboard flows, only partial persistence in the
 * performance spec.
 */

test.describe('canvas tool shortcuts', () => {
  test('reflects letter and numeric shortcuts in the toolbar', async ({ page }) => {
    await openFreshCanvas(page);

    await page.keyboard.press('r');
    await expect(toolButton(page, 'Rectangle')).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('o');
    await expect(toolButton(page, 'Ellipse')).toHaveAttribute('aria-pressed', 'true');
    await expect(toolButton(page, 'Rectangle')).toHaveAttribute('aria-pressed', 'false');

    await page.keyboard.press('1');
    await expect(toolButton(page, 'Selection')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('canvas pointer drawing', () => {
  test('draws a rectangle with the pointer and persists it', async ({ page }) => {
    await openFreshCanvas(page);

    await drawRectangle(page);
    await expectElementCount(page, 1);

    const [element] = await persistedElements(page);
    expect(element?.type).toBe('rectangle');
    // The drag defined the box: a 160x120 screen-space draw at zoom 1.
    expect(element?.width).toBeGreaterThan(100);
    expect(element?.height).toBeGreaterThan(60);

    // Drawing once reverts to the selection tool (tool lock is off by default),
    // so the next click does not start another shape.
    await expect(toolButton(page, 'Selection')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Escape cancels an in-progress draw without committing it', async ({ page }) => {
    await openFreshCanvas(page);

    await selectTool(page, 'r', 'Rectangle');
    const box = await canvasBox(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    await page.mouse.move(cx - 80, cy - 60);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy + 60, { steps: 10 });
    await page.keyboard.press('Escape');
    await page.mouse.up();

    // Give the (absent) persistence debounce more than its window to fire.
    await page.waitForTimeout(800);
    await expectElementCount(page, 0);
  });
});

test.describe('canvas touch navigation', () => {
  test.use({ hasTouch: true });

  test('pinches out of a draft and draws again without leaving a ghost shape', async ({ page }) => {
    await openFreshCanvas(page);
    await selectTool(page, 'r', 'Rectangle');
    const box = await canvasBox(page);
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height / 2);
    const touch = await page.context().newCDPSession(page);
    const first = { id: 1, x: x - 50, y };
    const second = { id: 2, x: x + 70, y };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...first, x: x - 20, y: y - 30 }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ ...first, x: x - 20, y: y - 30 }, second],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { ...first, x: x - 95, y: y - 30 },
        { ...second, x: x + 125 },
      ],
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByLabel('Zoom level')).not.toHaveText('100%');

    await drawRectangle(page);
    await expectElementCount(page, 1);
    expect((await persistedElements(page)).map(element => element.type)).toEqual(['rectangle']);
  });
});

test.describe('canvas keyboard deletion', () => {
  test('selects all and deletes through the keyboard', async ({ page }) => {
    await openFreshCanvas(page);

    await drawRectangle(page);
    await expectElementCount(page, 1);

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Delete');
    await expectElementCount(page, 0);
  });
});

test.describe('canvas history', () => {
  test('undoes and redoes a drawn rectangle', async ({ page }) => {
    await openFreshCanvas(page);

    await drawRectangle(page);
    await expectElementCount(page, 1);

    await page.keyboard.press('ControlOrMeta+z');
    await expectElementCount(page, 0);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expectElementCount(page, 1);
  });
});

test.describe('canvas modals', () => {
  test('opens the command palette from the keyboard and closes it with Escape', async ({
    page,
  }) => {
    await openFreshCanvas(page);

    const palette = page.getByRole('dialog', { name: 'Command palette' });
    // HelpModal's h2, which only renders while Help is open.
    const helpHeading = page.getByRole('heading', { name: 'Help' });
    await expect(palette).toBeHidden();

    await page.keyboard.press('ControlOrMeta+/');
    await expect(palette).toBeVisible();
    // Ctrl+/ is the command-palette chord the menu advertises; it must not also
    // open Help (the page used to bind the same chord to both).
    await expect(helpHeading).toBeHidden();

    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });
});

test.describe('canvas chrome on a narrow touch viewport', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

  test('keeps tool access and Help reachable and restores dialog focus', async ({ page }) => {
    await openFreshCanvas(page);

    const toolbar = page.getByRole('toolbar', { name: 'Drawing tools' });
    const rail = toolbar.locator('.canvas-toolbar-rail');
    const more = toolbar.getByRole('button', { name: 'Frame and library tools' });
    await expect(toolButton(page, 'Selection')).toBeInViewport({ ratio: 1 });
    await expect(more).toBeInViewport({ ratio: 1 });
    expect(await rail.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);

    await toolButton(page, 'Selection').focus();
    await page.keyboard.press('ArrowRight');
    await expect(toolButton(page, 'Rectangle')).toBeFocused();
    await expect(toolButton(page, 'Selection')).toHaveAttribute('aria-pressed', 'true');

    await more.tap();
    const menu = page.getByRole('menu', { name: 'More drawing tools' });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();

    const help = page.getByRole('button', { name: 'Help', exact: true });
    await expect(help).toBeInViewport({ ratio: 1 });
    await help.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Help' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('link', { name: 'Dripl on GitHub' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close help' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  });
});
