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
    expect(element?.width).toBeGreaterThan(100);
    expect(element?.height).toBeGreaterThan(60);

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
    const helpHeading = page.getByRole('heading', { name: 'Help' });
    await expect(palette).toBeHidden();

    await page.keyboard.press('ControlOrMeta+/');
    await expect(palette).toBeVisible();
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
    await expect(dialog.getByRole('button', { name: 'Done' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close help' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  });
});

test('keeps dark canvas dialogs usable on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await openFreshCanvas(page);
  const share = page.getByRole('button', { name: 'Share', exact: true });
  await share.click();
  const dialog = page.getByRole('dialog', { name: 'Share' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(share).toBeFocused();
});

test('exports the active format, including the native Dripl scene', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Canvas' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'DRIPL', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'DRIPL', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(dialog.getByLabel(/Export selected only/)).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export as DRIPL' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.dripl$/);
});

test('opens export options from the main canvas menu without a selection', async ({ page }) => {
  await openFreshCanvas(page);
  const menu = page.getByRole('button', { name: 'Open settings and options' });
  await menu.click();
  await page.getByRole('button', { name: 'Export options…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Canvas' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Export as PNG' })).toBeVisible();
  await expect(dialog.getByLabel(/Export selected only/)).toBeHidden();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

test('dismisses help and commits web link placement only on confirmation', async ({ page }) => {
  await openFreshCanvas(page);
  const help = page.getByRole('button', { name: 'Help', exact: true });
  await help.click();
  await page.getByRole('dialog', { name: 'Help' }).getByRole('button', { name: 'Done' }).click();
  await expect(help).toBeFocused();
  const more = page.getByRole('button', { name: 'Frame and library tools' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Web link' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add web link' });
  await dialog.getByLabel('URL', { exact: true }).fill('https://example.com');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expectElementCount(page, 0);
  await more.click();
  await page.getByRole('menuitem', { name: 'Web link' }).click();
  await dialog.getByLabel('URL', { exact: true }).fill('https://example.com');
  await dialog.getByRole('button', { name: 'Place link' }).click();
  await expect(dialog).toBeHidden();
  const box = await canvasBox(page);
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.65, { steps: 8 });
  await page.mouse.up();
  await expectElementCount(page, 1);
  expect((await persistedElements(page))[0]?.type).toBe('embed');
});

test('imports a Mermaid flowchart as editable elements with one undo step', async ({ page }) => {
  await openFreshCanvas(page);
  await page.getByRole('button', { name: 'Frame and library tools' }).click();
  await page.getByRole('menuitem', { name: 'Mermaid to Dripl' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mermaid to Dripl' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Mermaid source').fill('flowchart TD\nA -->');
  await expect(dialog.getByRole('button', { name: 'Insert diagram' })).toBeDisabled();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expectElementCount(page, 0);
  await dialog.getByLabel('Mermaid source').fill('flowchart TD\nA[Start] --> B{Ready?}');
  await dialog.getByRole('button', { name: 'Insert diagram' }).click();
  await expect(dialog).toBeHidden();
  await expectElementCount(page, 5);
  expect((await persistedElements(page)).map(element => element.type).sort()).toEqual([
    'arrow',
    'diamond',
    'rectangle',
    'text',
    'text',
  ]);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectElementCount(page, 5);
});

test('inserts library shapes repeatedly without replacing or reusing element IDs', async ({
  page,
}) => {
  await openFreshCanvas(page);
  for (let count = 1; count <= 2; count++) {
    await page.getByRole('button', { name: 'Frame and library tools' }).click();
    await page.getByRole('menuitem', { name: 'Insert from shape library' }).click();
    const dialog = page.getByRole('dialog', { name: 'Shape library' });
    await dialog.getByLabel('Search shapes').fill('Flowchart');
    await dialog.getByRole('button', { name: 'Insert Flowchart symbols' }).click();
    await expect(dialog).toBeHidden();
    await expectElementCount(page, count * 6);
  }
  const elements = await persistedElements(page);
  expect(new Set(elements.map(element => element.id)).size).toBe(12);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 6);
});

test('cancels a selected scene safely and merges only after explicit confirmation', async ({
  page,
}) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const original = await persistedElements(page);
  await page.getByRole('button', { name: 'Open settings and options' }).click();
  await page.getByRole('button', { name: 'Export options…' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Canvas' });
  for (const action of ['Cancel', 'Merge drawing']) {
    const chooser = page.waitForEvent('filechooser');
    await exportDialog.getByRole('button', { name: 'Import scene' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'drawing.dripl',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(original)),
    });
    const confirmation = page.getByRole('dialog', { name: 'Import scene' });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: action }).click();
    await expect(confirmation).toBeHidden();
    await expectElementCount(page, action === 'Cancel' ? 1 : 2);
  }
  await exportDialog.getByRole('button', { name: 'Done' }).click();
  await expect(exportDialog).toBeHidden();
});

test('previews pasted spreadsheet data and inserts an editable chart only when confirmed', async ({
  page,
}) => {
  await openFreshCanvas(page);
  const paste = () =>
    page.getByRole('application', { name: 'Dripl drawing canvas' }).evaluate(canvas => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'Month\tRevenue\tCosts\nJan\t10\t-2\nFeb\t20\t-4');
      canvas.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
      );
    });
  await paste();
  const chart = page.getByRole('dialog', { name: 'Paste chart' });
  await expect(chart).toBeVisible();
  await expectElementCount(page, 0);
  await chart.getByRole('button', { name: 'Line chart' }).click();
  await expect(chart.getByRole('button', { name: 'Line chart' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await chart.getByRole('button', { name: 'Cancel' }).click();
  await expect(chart).toBeHidden();
  await expectElementCount(page, 0);
  await paste();
  await chart.getByRole('button', { name: 'Bar chart' }).click();
  await chart.getByLabel('Chart title').fill('Monthly balance');
  await chart.getByText('Edit chart data').click();
  await chart.getByLabel('Chart data').fill('Month;Revenue;Costs\nJan;11;-2\nFeb;20;-4');
  await chart.getByRole('button', { name: 'Change colors' }).click();
  await chart.getByRole('button', { name: 'Insert chart' }).click();
  await expect(chart).toBeHidden();
  await expect
    .poll(
      async () =>
        (await persistedElements(page)).filter(element => element.type === 'rectangle').length
    )
    .toBe(4);
  expect(
    (await persistedElements(page)).some(
      element => element.type === 'text' && element.text === 'Monthly balance'
    )
  ).toBe(true);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 0);
});

test('aligns separately drawn rectangles through the selection controls and can undo the move', async ({
  page,
}) => {
  await openFreshCanvas(page);
  const canvas = await canvasBox(page);
  for (const [x, y] of [
    [0.42, 0.35],
    [0.66, 0.6],
  ]) {
    await selectTool(page, 'r', 'Rectangle');
    await page.mouse.move(canvas.x + canvas.width * x!, canvas.y + canvas.height * y!);
    await page.mouse.down();
    await page.mouse.move(
      canvas.x + canvas.width * (x! + 0.1),
      canvas.y + canvas.height * (y! + 0.1),
      { steps: 8 }
    );
    await page.mouse.up();
  }
  await expectElementCount(page, 2);
  const original = (await persistedElements(page)).map(element => element.x);
  expect(new Set(original).size).toBe(2);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Align left', exact: true }).click();
  await expect
    .poll(async () => new Set((await persistedElements(page)).map(el => el.x)).size)
    .toBe(1);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await persistedElements(page)).map(el => el.x)).toEqual(original);
});

test('links two elements and navigates via the properties panel', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  for (const x of [0.43, 0.68]) {
    await selectTool(page, 'r', 'Rectangle');
    await page.mouse.move(box.x + box.width * x, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * x + 100, box.y + box.height * 0.4 + 70, { steps: 5 });
    await page.mouse.up();
  }
  await expectElementCount(page, 2);
  const [first, second] = await persistedElements(page);
  await page.mouse.click(box.x + box.width * 0.68 + 50, box.y + box.height * 0.4);
  const selector = page.getByLabel('Link to element');
  await expect(selector).toBeVisible();
  await selector.selectOption(first!.id);
  await expect
    .poll(
      async () => (await persistedElements(page)).find(element => element.id === second!.id)?.link
    )
    .toBe('#element=' + first!.id);
  await page.getByRole('button', { name: 'Go to linked element' }).click();
  await expect(selector).toHaveValue('');
});

test('reopens and updates a chart as a radar chart, then restores the original with undo', async ({
  page,
}) => {
  await openFreshCanvas(page);
  const canvas = page.getByRole('application', { name: 'Dripl drawing canvas' });
  await canvas.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'Metric\tScore\nA\t1\nB\t2\nC\t3');
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })
    );
  });
  const paste = page.getByRole('dialog', { name: 'Paste chart' });
  await paste.getByRole('button', { name: 'Insert chart' }).click();
  await expect(paste).toBeHidden();
  await expect
    .poll(
      async () =>
        (await persistedElements(page)).filter(element => element.type === 'rectangle').length
    )
    .toBe(3);
  await page.reload();
  await expect(canvas).toBeVisible();
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Edit chart', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit chart' });
  await expect(edit).toBeVisible();
  await edit.getByLabel('Chart title').fill('Radar review');
  await edit.getByRole('button', { name: 'Radar', exact: true }).click();
  await edit.getByLabel('Chart data').fill('Metric;Score\nA;9\nB;4\nC;6');
  await edit.getByRole('button', { name: 'Apply changes' }).click();
  await expect(edit).toBeHidden();
  await expect
    .poll(
      async () =>
        (await persistedElements(page)).filter(element => element.type === 'ellipse').length
    )
    .toBe(3);
  expect((await persistedElements(page)).some(element => element.text === 'Radar review')).toBe(
    true
  );
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(
      async () =>
        (await persistedElements(page)).filter(element => element.type === 'rectangle').length
    )
    .toBe(3);
});

test('imports Mermaid class and ER models from the example picker', async ({ page }) => {
  await openFreshCanvas(page);
  for (const [example, label] of [
    ['Class', '+move()'],
    ['ER', 'customer_id FK'],
  ]) {
    await page.getByRole('button', { name: 'Frame and library tools' }).click();
    await page.getByRole('menuitem', { name: 'Mermaid to Dripl' }).click();
    const modal = page.getByRole('dialog', { name: 'Mermaid to Dripl' });
    await modal.getByLabel('Example').selectOption(example!);
    await modal.getByRole('button', { name: 'Insert diagram' }).click();
    await expect(modal).toBeHidden();
    await expect
      .poll(async () =>
        (await persistedElements(page)).some(
          element => element.type === 'text' && element.text?.includes(label!)
        )
      )
      .toBe(true);
  }
});

test('imports a styled Mermaid subgraph and keeps its children editable', async ({ page }) => {
  await openFreshCanvas(page);
  await page.getByRole('button', { name: 'Frame and library tools' }).click();
  await page.getByRole('menuitem', { name: 'Mermaid to Dripl' }).click();
  const modal = page.getByRole('dialog', { name: 'Mermaid to Dripl' });
  await modal.getByLabel('Example').selectOption('Styled');
  await modal.getByRole('button', { name: 'Insert diagram' }).click();
  await expect(modal).toBeHidden();
  await expect
    .poll(
      async () => (await persistedElements(page)).filter(element => element.type === 'frame').length
    )
    .toBe(1);
  await expect
    .poll(
      async () => (await persistedElements(page)).filter(element => element.type === 'arrow').length
    )
    .toBe(2);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 0);
});

test('creates a connected flowchart node through the properties controls and follows its deep link', async ({
  page,
}) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const canvas = page.getByRole('application', { name: 'Dripl drawing canvas' });
  await canvas.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Add node right' }).click();
  await expectElementCount(page, 4);
  const nodes = (await persistedElements(page)).filter(element => element.type === 'rectangle');
  const url = new URL(page.url());
  url.searchParams.set('element', nodes[1]!.id);
  await page.goto(url.toString());
  await expect(page.getByRole('button', { name: 'Select connected diagram' })).toBeVisible();
  await page.getByRole('button', { name: 'Select connected diagram' }).click();
  await canvas.focus();
  await page.keyboard.press('Delete');
  await expectElementCount(page, 0);
});

test('Alt-Shift drags a horizontal copy and undo removes only the copy', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const [original] = await persistedElements(page);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80;
  const y = box.y + box.height / 2 + 20;
  await page.mouse.move(x, y);
  await page.keyboard.down('Alt');
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(x + 220, y + 40, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.keyboard.up('Alt');
  await expectElementCount(page, 2);
  const [source, copy] = await persistedElements(page);
  expect(source).toEqual(original);
  expect(copy!.x).toBeCloseTo(original!.x + 220);
  expect(copy!.y).toBe(original!.y);
  await page.keyboard.press('Control+z');
  await expectElementCount(page, 1);
  expect((await persistedElements(page))[0]?.id).toBe(original!.id);
});

test('labels, duplicates and edits a rectangle without leaving orphan labels', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80;
  const y = box.y + box.height / 2;
  const editor = page.getByLabel('Canvas text', { exact: true });
  await page.mouse.dblclick(x, y);
  await expect(editor).toBeVisible();
  await editor.press('Escape');
  await expectElementCount(page, 1);
  await page.mouse.dblclick(x, y);
  await editor.fill('Original');
  await editor.press('Enter');
  await expectElementCount(page, 2);
  // Start inside the shape: the left edge is the selected rectangle's resize handle,
  // and Alt-drag on a handle resizes from center instead of duplicating.
  await page.mouse.move(x + 40, y);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  await page.mouse.move(x + 260, y, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expectElementCount(page, 4);
  await page.keyboard.press('Escape');
  await page.mouse.dblclick(x + 220, y);
  await expect(editor).toHaveValue('Original');
  await editor.fill('Copy');
  await editor.press('Enter');
  await expect
    .poll(async () =>
      (await persistedElements(page))
        .filter(element => element.type === 'text')
        .map(element => element.text)
    )
    .toEqual(['Original', 'Copy']);
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () =>
      (await persistedElements(page))
        .filter(element => element.type === 'text')
        .map(element => element.text)
    )
    .toEqual(['Original', 'Original']);
});

test('a copied standalone text can be selected after Escape', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await selectTool(page, 't', 'Text');
  await page.mouse.click(x, y);
  const editor = page.getByLabel('Canvas text', { exact: true });
  await editor.fill('Testing');
  await editor.press('Enter');
  await expectElementCount(page, 1);
  await page.mouse.dblclick(x + 15, y + 10);
  await expect(editor).toHaveValue('Testing');
  await editor.press('Escape');
  await page.mouse.move(x + 15, y + 10);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  await page.mouse.move(x + 215, y + 10, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expectElementCount(page, 2);
  const [original, copy] = await persistedElements(page);
  await page.keyboard.press('Escape');
  await page.mouse.move(x + 215, y + 10);
  await page.mouse.down();
  await page.mouse.move(x + 215, y + 110, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(async () => (await persistedElements(page)).find(element => element.id === copy!.id)?.y)
    .toBeCloseTo(copy!.y + 100);
  expect(
    (await persistedElements(page)).find(element => element.id === original!.id)
  ).toMatchObject({
    id: original!.id,
    type: 'text',
    text: original!.text,
    x: original!.x,
    y: original!.y,
    width: original!.width,
    height: original!.height,
  });
});

test('clicks to place a multi-point line and commits with Enter', async ({ page }) => {
  await openFreshCanvas(page);
  await selectTool(page, 'l', 'Line');
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 120,
    y = box.y + box.height / 2 - 90;
  await page.mouse.click(x, y);
  await page.mouse.move(x + 100, y);
  await page.mouse.click(x + 100, y);
  await page.mouse.move(x + 100, y + 120);
  await page.mouse.click(x + 100, y + 120);
  await page.keyboard.press('Enter');
  await expectElementCount(page, 1);
  const [line] = await persistedElements(page);
  expect(line?.type).toBe('line');
  expect((line as unknown as { points: unknown[] }).points).toHaveLength(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 0);
});

test('finds text without changing selection', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await selectTool(page, 't', 'Text');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const editor = page.getByLabel('Canvas text', { exact: true });
  await editor.fill('Find this note');
  await editor.press('Enter');
  await expectElementCount(page, 1);
  await page.keyboard.press('ControlOrMeta+f');
  const search = page.getByLabel('Search canvas text');
  await expect(search).toBeVisible();
  await search.fill('this note');
  await expect(page.getByLabel('Find on canvas', { exact: true }).getByText('1 / 1')).toBeVisible();
  await search.press('Escape');
  await expect(search).toBeHidden();
  await expectElementCount(page, 1);
});

test('eraser previews before release and Escape keeps the drawing', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80,
    y = box.y + box.height / 2;
  await selectTool(page, 'x', 'Eraser');
  await page.mouse.move(x, y - 20);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 8 });
  await expectElementCount(page, 1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expectElementCount(page, 1);
  await selectTool(page, 'x', 'Eraser');
  await page.mouse.move(x, y - 20);
  await page.mouse.down();
  await page.mouse.move(x, y + 20, { steps: 8 });
  await page.mouse.up();
  await expectElementCount(page, 0);
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 1);
});

test('wraps a selection in a named frame and releases the children', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.getByRole('button', { name: 'Wrap in frame' }).click();
  await expectElementCount(page, 2);
  const frame = (await persistedElements(page)).find(element => element.type === 'frame')!;
  await expect
    .poll(async () =>
      (await persistedElements(page)).some(
        element => (element as unknown as { frameId?: string }).frameId === frame.id
      )
    )
    .toBe(true);
});

test('trackpad panning preserves zoom and modified wheel zooms', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const level = page.getByLabel('Zoom level');
  await expect(level).toHaveText('100%');
  await page.mouse.wheel(100, 120);
  await expect(level).toHaveText('100%');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect(level).not.toHaveText('100%');
});

test('Alt clicks through overlapping shapes without duplicating them', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80,
    y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await page.keyboard.press('ControlOrMeta+d');
  await expectElementCount(page, 2);
  await page.keyboard.press('Escape');
  await page.mouse.move(x + 10, y);
  await page.keyboard.down('Alt');
  await page.mouse.click(x + 10, y);
  await page.mouse.click(x + 10, y);
  await page.keyboard.up('Alt');
  await expectElementCount(page, 2);
});

test('holding Alt during an active drag copies once and undo restores the original', async ({
  page,
}) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const [original] = await persistedElements(page);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 5 });
  await page.keyboard.down('Alt');
  await page.mouse.move(x + 200, y, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expectElementCount(page, 2);
  const [source, copy] = await persistedElements(page);
  expect(source?.id).toBe(original?.id);
  expect(source?.x).toBeCloseTo(original!.x);
  expect(copy?.x).toBeCloseTo(original!.x + 200);
  await page.keyboard.press('ControlOrMeta+z');
  await expectElementCount(page, 1);
});

test('nested groups survive ungroup, undo and reopening the canvas', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2 - 220;
  for (let index = 0; index < 3; index++) {
    await selectTool(page, 'r', 'Rectangle');
    const start = x + 200 * index;
    await page.mouse.move(start, y - 60);
    await page.mouse.down();
    await page.mouse.move(start + 100, y + 40, { steps: 6 });
    await page.mouse.up();
  }
  await expectElementCount(page, 3);
  await page.mouse.click(x, y);
  await page.keyboard.down('Shift');
  await page.mouse.click(x + 200, y);
  await page.keyboard.up('Shift');
  await page.keyboard.press('ControlOrMeta+g');
  const groups = async () =>
    (await persistedElements(page)).map(
      element => (element as unknown as { groupIds?: string[] }).groupIds ?? []
    );
  await expect.poll(async () => (await groups()).map(path => path.length)).toEqual([1, 1, 0]);
  const inner = (await groups())[0]![0];
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+g');
  await expect.poll(async () => (await groups()).map(path => path.length)).toEqual([2, 2, 1]);
  await page.reload();
  await expectElementCount(page, 3);
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+Shift+g');
  await expect.poll(groups).toEqual([[inner], [inner], []]);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await groups()).map(path => path.length)).toEqual([2, 2, 1]);
});

test('pen mode lets touch pan without drawing and accepts pen pressure', async ({ page }) => {
  await openFreshCanvas(page);
  await page.getByRole('button', { name: 'Pen mode' }).click();
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await selectTool(page, 'p', 'Freehand');
  const box = await canvasBox(page);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, id: 1 }],
  });
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: x + 80, y: y + 40, id: 1 }],
  });
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expectElementCount(page, 0);
  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    pointerType: 'pen',
    force: 0.2,
  });
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: x + 60,
    y: y + 20,
    buttons: 1,
    pointerType: 'pen',
    force: 0.9,
  });
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: x + 60,
    y: y + 20,
    button: 'left',
    buttons: 0,
    pointerType: 'pen',
  });
  await expectElementCount(page, 1);
  expect((await persistedElements(page))[0]?.type).toBe('freedraw');
});

test('locks a shape and unlocks it from its context menu', async ({ page }) => {
  await openFreshCanvas(page);
  await drawRectangle(page);
  await expectElementCount(page, 1);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2 - 80;
  const y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await page.getByRole('button', { name: 'Lock selection', exact: true }).click();
  await expect.poll(async () => (await persistedElements(page))[0]?.locked).toBe(true);
  await page.mouse.click(x, y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Unlock', exact: true }).click();
  await expect.poll(async () => (await persistedElements(page))[0]?.locked).toBe(false);
});

test('long press opens a canvas context menu without modifying the scene', async ({ page }) => {
  await openFreshCanvas(page);
  const box = await canvasBox(page);
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, id: 1 }],
  });
  await expect(page.getByRole('menu', { name: 'Canvas context menu' })).toBeVisible();
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expectElementCount(page, 0);
});
