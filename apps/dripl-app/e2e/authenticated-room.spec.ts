import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { drawRectangle, toolButton } from './helpers/canvas';

const fixture = {
  email: process.env.E2E_ROOM_ACCOUNT_EMAIL,
  password: process.env.E2E_ROOM_ACCOUNT_PASSWORD,
  frontend: process.env.E2E_BASE_URL,
  api: process.env.E2E_ROOM_API_BASE_URL,
};

type SceneElement = { id: string; type: string };

type RoomFrame = {
  type: string;
  message?: string;
  readOnly?: boolean;
  complete?: boolean;
  elements?: SceneElement[];
  delta?: { added?: SceneElement[] };
};

// The API answers in its standard envelope (`{ data: ... }`), pinned by
// http-server's roomRoutes contract tests.
type RoomResponse = { data: { room: { isPublic: boolean; content: string } } };

test('persists a private drawing and revokes its open socket after sign-out', async ({ page }) => {
  test.skip(!fixture.email, 'Requires a disposable, verified room-test account');
  test.slow();
  const { email, password, frontend, api } = fixture;
  if (!email || !password || !frontend || !api) {
    throw new Error('Configure the room test account and both production-stack URLs together');
  }

  const frames: RoomFrame[] = [];
  page.on('websocket', socket => {
    socket.on('framereceived', ({ payload }) => {
      frames.push(JSON.parse(payload.toString()) as RoomFrame);
    });
  });

  await page.goto('/login?next=%2Fteams');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in with email' }).click();
  await expect(page).toHaveURL(/\/teams$/);
  await expect(page.getByRole('heading', { name: 'Collaboration rooms' })).toBeVisible();
  const session = (await page.context().cookies()).find(cookie => cookie.name === 'dripl-session');
  expect(session?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('dripl-session');

  await page.getByLabel('Room name').fill(`Release check ${randomUUID()}`);
  await page.getByRole('button', { name: 'Create private room' }).click();
  await expect(page).toHaveURL(/\/canvas\/[^/?#]+$/);
  const slug = new URL(page.url()).pathname.split('/').at(-1)!;
  await expect
    .poll(() => frames.find(frame => frame.type === 'sync_room_state'))
    .toMatchObject({ readOnly: false, elements: [] });
  await expect(toolButton(page, 'Rectangle')).toBeEnabled();
  await drawRectangle(page);

  const acceptedRectangle = () =>
    frames
      .filter(frame => frame.type === 'scene-ack' && frame.complete)
      .flatMap(frame => frame.delta?.added ?? [])
      .find(element => element.type === 'rectangle');
  await expect.poll(acceptedRectangle).toMatchObject({ id: expect.any(String), type: 'rectangle' });
  const rectangle = acceptedRectangle()!;

  // The acknowledgement checks the live room. The owner-scoped REST read checks
  // the separate scheduled database write before rejoining the editor.
  const roomApiPath = `/rooms/${encodeURIComponent(slug)}`;
  const publicApi = new URL(api);
  if (publicApi.hostname !== new URL(frontend).hostname) {
    // With separate cookie hosts, only the first-party request can use the
    // signed-in session. The API must reject the browser's direct request.
    const direct = await page.request.get(`${api.replace(/\/$/, '')}${roomApiPath}`);
    expect(direct.status()).toBe(401);
  }
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          new URL(`/api/backend${roomApiPath}`, frontend).href
        );
        if (!response.ok()) return { status: response.status() };
        const { data } = (await response.json()) as RoomResponse;
        const { room } = data;
        const content = JSON.parse(room.content) as SceneElement[] | { elements: SceneElement[] };
        return {
          status: response.status(),
          isPublic: room.isPublic,
          elements: Array.isArray(content) ? content : content.elements,
        };
      },
      { timeout: 15_000 }
    )
    .toMatchObject({ status: 200, isPublic: false, elements: [rectangle] });

  const frameCount = frames.length;
  await page.reload();
  await expect
    .poll(() => frames.slice(frameCount).find(frame => frame.type === 'sync_room_state'))
    .toMatchObject({ readOnly: false, elements: [rectangle] });
  await expect(toolButton(page, 'Rectangle')).toBeEnabled();

  const logoutStart = frames.length;
  const logout = await page.request.post(new URL('/api/auth/logout', frontend).href, {
    headers: { Origin: new URL(frontend).origin },
  });
  expect(logout.status()).toBe(200);
  // The page stays open so the server has to revoke the already-open socket.
  await expect
    .poll(
      () =>
        frames
          .slice(logoutStart)
          .some(
            frame => frame.type === 'error' && frame.message === 'Room access has been revoked'
          ),
      { timeout: 22_000 }
    )
    .toBe(true);
});
