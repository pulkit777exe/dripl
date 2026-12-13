import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { FileInitialData } from '@/components/canvas/FileCanvasRoute';

const redirect = vi.hoisted(() =>
  vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
);

const serverApiGet = vi.hoisted(() =>
  vi.fn<(path: string, options: { token: string | null; cache: string }) => Promise<unknown>>()
);

const routeProps = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));

vi.mock('@/lib/server/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/server/api')>();
  return { ...actual, serverApiGet };
});

vi.mock('@/lib/server/session', () => ({
  readSessionUserId: vi.fn(),
  readSessionBearer: vi.fn(),
}));

vi.mock('@/components/canvas/FileCanvasRoute', () => ({
  FileCanvasRoute: (props: unknown) => {
    routeProps(props);
    return null;
  },
}));

vi.mock('@dripl/common', async importOriginal => {
  const actual = await importOriginal<typeof import('@dripl/common')>();
  return { ...actual, logError: vi.fn() };
});

import { ServerApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import FilePage from '@/app/file/[id]/page';

const FILE_ID = 'file-abc';
const TOKEN = 'session-token-value';
const USER_ID = 'user-1';

type SentInitialData = FileInitialData;

function sentRoute(): {
  fileId: string;
  fileName: string;
  updatedAt: string;
  initialData: SentInitialData;
} {
  const call = routeProps.mock.calls.at(-1);
  if (call === undefined) throw new Error('FileCanvasRoute was never rendered');
  return call[0] as {
    fileId: string;
    fileName: string;
    updatedAt: string;
    initialData: SentInitialData;
  };
}

function fileResponse(overrides: Record<string, unknown> = {}) {
  return {
    file: {
      id: FILE_ID,
      name: 'My Canvas',
      preview: null,
      folderId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-02-02T00:00:00.000Z',
      shareToken: null,
      sharePermission: null,
      shareExpiresAt: null,
      content: [],
      encryptedPayload: null,
      ...overrides,
    },
  };
}

async function renderPage(id = FILE_ID) {
  const node = await FilePage({ params: Promise.resolve({ id }) });
  if (!React.isValidElement(node)) throw new Error('the page returned no element');
  return render(node);
}

async function redirectTargetFor(id = FILE_ID): Promise<string> {
  try {
    await FilePage({ params: Promise.resolve({ id }) });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('NEXT_REDIRECT:')) {
      return error.message.slice('NEXT_REDIRECT:'.length);
    }
    throw error;
  }
  throw new Error('the page did not redirect');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readSessionUserId).mockResolvedValue(USER_ID);
  vi.mocked(readSessionBearer).mockResolvedValue(TOKEN);
  serverApiGet.mockResolvedValue(fileResponse());
});

describe('/file/[id] — who is asking', () => {
  it('sends an anonymous visitor to sign in without calling the API', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/file/${FILE_ID}`)}`);
    expect(serverApiGet).not.toHaveBeenCalled();
  });

  it('sends a caller with no verified token to sign in', async () => {
    vi.mocked(readSessionBearer).mockResolvedValue(null);

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/file/${FILE_ID}`)}`);
    expect(serverApiGet).not.toHaveBeenCalled();
  });

  it('encodes the file id into the sign-in detour', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    const target = await redirectTargetFor('a/b c');

    expect(target).toBe(`/login?next=${encodeURIComponent('/file/a/b c')}`);
  });

  it('encodes the file id into the upstream path', async () => {
    await renderPage('a/b c');

    expect(serverApiGet.mock.calls[0]![0]).toBe('/files/a%2Fb%20c');
  });
});

describe('/file/[id] — the fetch', () => {
  it('asks for an uncached response', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]![1].cache).toBe('no-store');
  });

  it('forwards the verified session token', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]![1].token).toBe(TOKEN);
  });

  it('renders the response metadata, not the requested id', async () => {
    serverApiGet.mockResolvedValue(
      fileResponse({ id: 'renamed-id', name: 'Renamed', updatedAt: '2026-03-03T00:00:00.000Z' })
    );

    await renderPage(FILE_ID);

    expect(sentRoute()).toMatchObject({
      fileId: 'renamed-id',
      fileName: 'Renamed',
      updatedAt: '2026-03-03T00:00:00.000Z',
    });
  });
});

describe('/file/[id] — a refused request', () => {
  it.each([401, 403])('redirects to sign in on a %i', async status => {
    serverApiGet.mockRejectedValue(new ServerApiError(status, 'Not yours'));

    const target = await redirectTargetFor();

    expect(target).toBe(`/login?next=${encodeURIComponent(`/file/${FILE_ID}`)}`);
    expect(routeProps).not.toHaveBeenCalled();
  });

  it('does not render a canvas on a refusal', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(403, 'Not yours'));

    await expect(FilePage({ params: Promise.resolve({ id: FILE_ID }) })).rejects.toThrow(
      'NEXT_REDIRECT:'
    );
    expect(routeProps).not.toHaveBeenCalled();
  });
});

describe('/file/[id] — a response that is not the file', () => {
  it.each([
    ['a 404', () => new ServerApiError(404, 'File not found')],
    ['a 500', () => new ServerApiError(500, 'Internal error')],
    ['a transport failure', () => new TypeError('fetch failed')],
  ])(
    'renders the unavailable panel for %s instead of an empty canvas',
    async (_label, makeError) => {
      serverApiGet.mockRejectedValue(makeError());

      await renderPage();

      expect(screen.getByText('This canvas could not be loaded.')).toBeInTheDocument();
      expect(routeProps).not.toHaveBeenCalled();
    }
  );

  it('offers a way back to the dashboard from the unavailable panel', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'File not found'));

    await renderPage();

    expect(screen.getByRole('link', { name: /back to dashboard/i })).toHaveAttribute(
      'href',
      '/dashboard'
    );
  });

  it('does not present the file name on a load failure', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'File not found'));

    await renderPage();

    expect(screen.queryByText('My Canvas')).toBeNull();
    expect(routeProps).not.toHaveBeenCalled();
  });
});

describe('/file/[id] — the stored content', () => {
  it('reads a bare element array, the pre-appState shape', async () => {
    const elements = [{ id: 'e1', type: 'rectangle' }];
    serverApiGet.mockResolvedValue(fileResponse({ content: elements }));

    await renderPage();

    expect(sentRoute().initialData.elements).toEqual(elements);
    expect(sentRoute().initialData.appState).toBeNull();
  });

  it('uses the persisted viewport when the file API returns its usual bare content array', async () => {
    const content = [{ id: 'e1', type: 'rectangle' }];
    const appState = { zoom: 2.5, panX: 28, panY: -13 };
    serverApiGet.mockResolvedValue(fileResponse({ content, appState }));

    await renderPage();

    expect(sentRoute().initialData).toEqual({ elements: content, appState });
  });

  it('reads elements and appState from the current shape', async () => {
    const appState = { zoom: 2, panX: 40, panY: -12 };
    serverApiGet.mockResolvedValue(
      fileResponse({ content: { elements: [{ id: 'e1' }], appState } })
    );

    await renderPage();

    expect(sentRoute().initialData.elements).toEqual([{ id: 'e1' }]);
    expect(sentRoute().initialData.appState).toBe(appState);
  });

  it.each([
    ['the payload is a bare string', 'not an object'],
    ['the payload is a number', 7],
    ['the payload is null', null],
    ['the payload is undefined', undefined],
  ])('degrades to an empty scene when %s', async (_label, content) => {
    serverApiGet.mockResolvedValue(fileResponse({ content }));

    await renderPage();

    expect(sentRoute().initialData.elements).toEqual([]);
    expect(sentRoute().initialData.appState).toBeNull();
  });

  it.each([
    ['elements is a string', { elements: 'nope', appState: { zoom: 3 } }],
    ['elements is an object', { elements: { id: 'e1' }, appState: null }],
    ['elements is missing', { appState: { zoom: 3 } }],
  ])(
    'drops an unreadable element list when %s but keeps a usable appState',
    async (_label, content) => {
      serverApiGet.mockResolvedValue(fileResponse({ content }));

      await renderPage();

      expect(sentRoute().initialData.elements).toEqual([]);
      const appState = content as { appState?: unknown };
      expect(sentRoute().initialData.appState).toEqual(appState.appState ?? null);
    }
  );

  it.each([
    ['appState is a string', 'nope'],
    ['appState is a number', 7],
    ['appState is null', null],
  ])('keeps the elements but drops the appState when %s', async (_label, appState) => {
    serverApiGet.mockResolvedValue(
      fileResponse({ content: { elements: [{ id: 'e1' }], appState } })
    );

    await renderPage();

    expect(sentRoute().initialData.elements).toEqual([{ id: 'e1' }]);
    expect(sentRoute().initialData.appState).toBeNull();
  });

  it('hands the stored elements over untouched', async () => {
    const elements = [{ id: 'e1', type: 'rectangle', x: 1 }];
    serverApiGet.mockResolvedValue(fileResponse({ content: { elements, appState: null } }));

    await renderPage();

    expect(sentRoute().initialData.elements[0]).toBe(elements[0]);
  });
});
