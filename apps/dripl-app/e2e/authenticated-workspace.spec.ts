import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { drawRectangle, toolButton } from './helpers/canvas';

const email = process.env.E2E_ROOM_ACCOUNT_EMAIL;
const password = process.env.E2E_ROOM_ACCOUNT_PASSWORD;
const recipientEmail = process.env.E2E_RECIPIENT_EMAIL;
const recipientPassword = process.env.E2E_RECIPIENT_PASSWORD;

test('organizes, saves, shares and revokes a canvas in a verified workspace', async ({
  page,
  browser,
}) => {
  test.skip(!email || !password, 'Requires a disposable, verified account');
  test.slow();
  if (!email || !password) throw new Error('Missing workspace test account');
  page.setDefaultTimeout(10_000);

  await page.addInitScript(() => {
    localStorage.setItem(
      'dripl-cookie-consent',
      JSON.stringify({
        accepted: false,
        preferences: { necessary: true, analytics: false, marketing: false },
      })
    );
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/login?next=%2Fdashboard');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in with email' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('link', { name: 'Collections' }).click();
  await expect(page.getByRole('heading', { name: 'Collections' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);

  const collectionName = `Collection ${randomUUID().slice(0, 8)}`;
  const renamed = `${collectionName} renamed`;
  await page.getByRole('button', { name: 'New collection' }).click();
  await page.getByLabel('Collection name').fill(collectionName);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('link', { name: new RegExp(collectionName) })).toBeVisible();
  await page.getByRole('button', { name: `Rename ${collectionName}` }).click();
  await page.getByLabel('Collection name').fill(renamed);
  await page.getByRole('button', { name: 'Save name' }).click();
  await page.getByRole('link', { name: new RegExp(renamed) }).click();
  await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
  const collectionUrl = page.url();
  const folderId = new URL(collectionUrl).searchParams.get('folder');
  expect(folderId).toBeTruthy();

  await page.getByRole('button', { name: 'New canvas', exact: true }).first().click();
  await expect(page).toHaveURL(/\/file\/[^/?#]+$/);
  const fileId = new URL(page.url()).pathname.split('/').at(-1)!;
  await expect(page.locator('canvas').last()).toBeVisible();
  await expect(toolButton(page, 'Rectangle')).toBeEnabled();
  await page.getByRole('application', { name: 'Dripl drawing canvas' }).focus();
  await drawRectangle(page);
  const file = async () => {
    const response = await page.request.get(`/api/backend/files/${encodeURIComponent(fileId)}`);
    if (!response.ok()) return null;
    const body = await response.json();
    return body.file ?? body.data?.file;
  };
  await expect
    .poll(file, { timeout: 15_000 })
    .toMatchObject({ folderId, content: [expect.objectContaining({ type: 'rectangle' })] });

  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Share' });
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  const link = share.getByLabel('Shareable link');
  await expect(link).not.toHaveValue('');
  const shareUrl = await link.inputValue();
  const guest = await browser.newContext();
  try {
    const guestPage = await guest.newPage();
    await guestPage.goto(shareUrl);
    await expect(guestPage.getByText('View only', { exact: true })).toBeVisible();
    await expect(guestPage.locator('canvas').last()).toBeVisible();
    await expect(guestPage.getByRole('toolbar', { name: 'Drawing tools' })).toBeHidden();
    await share.getByRole('button', { name: 'Turn off link sharing' }).click();
    await share.getByRole('button', { name: 'Turn off link sharing' }).click();
    await expect(share.getByText('Link sharing is off.')).toBeVisible();
    await guestPage.reload();
    await expect(guestPage.getByRole('heading', { name: "This file doesn't exist" })).toBeVisible();
  } finally {
    await guest.close();
  }

  if (recipientEmail && recipientPassword) {
    await share.getByLabel('Recipient email').fill(recipientEmail);
    await share.getByRole('button', { name: 'Grant access' }).click();
    await expect(share.getByText(`${recipientEmail} can now view this canvas.`)).toBeVisible();
    const recipient = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const recipientPage = await recipient.newPage();
      await recipientPage.goto('/login?next=%2Fdashboard%2Ffolders');
      await recipientPage.getByLabel('Email address').fill(recipientEmail);
      await recipientPage.getByLabel('Password').fill(recipientPassword);
      await recipientPage.getByRole('button', { name: 'Sign in with email' }).click();
      await expect(recipientPage.getByRole('link', { name: 'Untitled canvas' })).toBeVisible();
      await expect(
        recipientPage.getByRole('button', { name: 'Actions for Untitled canvas' })
      ).toBeHidden();
      const frames: { type: string; message?: string; readOnly?: boolean; elements?: unknown[] }[] =
        [];
      recipientPage.on('websocket', socket => {
        if (new URL(socket.url()).pathname.startsWith('/_next/')) return;
        socket.on('framereceived', ({ payload }) => frames.push(JSON.parse(payload.toString())));
      });
      await recipientPage.getByRole('link', { name: 'Untitled canvas' }).click();
      await expect
        .poll(() => frames.find(frame => frame.type === 'sync_room_state'))
        .toMatchObject({
          readOnly: true,
          elements: [expect.objectContaining({ type: 'rectangle' })],
        });
      await expect(recipientPage.getByRole('toolbar', { name: 'Drawing tools' })).toBeHidden();
      await share.getByRole('button', { name: `Remove access for ${recipientEmail}` }).click();
      await expect(share.getByText(`Access removed for ${recipientEmail}.`)).toBeVisible();
      await expect
        .poll(
          () =>
            frames.some(
              frame => frame.type === 'error' && frame.message === 'Room access has been revoked'
            ),
          { timeout: 22_000 }
        )
        .toBe(true);
      await recipientPage.reload();
      await expect(
        recipientPage.getByRole('heading', { name: 'This shared canvas is unavailable.' })
      ).toBeVisible();
    } finally {
      await recipient.close();
    }
  }

  await page.goto(collectionUrl);
  await page.getByRole('button', { name: 'Actions for Untitled canvas' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const fileName = `Saved board ${randomUUID().slice(0, 8)}`;
  await page.getByRole('textbox', { name: 'Rename Untitled canvas' }).fill(fileName);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: fileName })).toBeVisible();
  await page.getByRole('button', { name: `Actions for ${fileName}` }).click();
  await page.getByRole('menuitem', { name: 'Move to collection' }).click();
  const move = page.getByRole('dialog', { name: 'Move canvas' });
  await move.getByLabel('Destination').selectOption('');
  await move.getByRole('button', { name: 'Move canvas' }).click();
  await expect(page.getByRole('link', { name: fileName })).toBeHidden();
  await expect.poll(file).toMatchObject({ name: fileName, folderId: null });
  await page.getByRole('link', { name: 'All Files', exact: true }).click();
  await expect(page.getByRole('link', { name: fileName })).toBeVisible();
  await page.getByRole('button', { name: `Actions for ${fileName}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page
    .getByRole('dialog', { name: 'Delete Canvas' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByRole('link', { name: fileName })).toBeHidden();
  await page.getByRole('link', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: `Delete ${renamed}` }).click();
  await page
    .getByRole('dialog', { name: 'Delete collection' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(page.getByRole('link', { name: new RegExp(renamed) })).toBeHidden();
});
