import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from '@testing-library/react';

const redirect = vi.hoisted(() =>
  vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  })
);

const serverApiGet = vi.hoisted(() =>
  vi.fn<(path: string, options: { token: string | null; cache: 'no-store' }) => Promise<unknown>>()
);

const dashboardFilesProps = vi.hoisted(() =>
  vi.fn<(props: { initial: DashboardInitialFilesShape }) => void>()
);

type DashboardInitialFilesShape = {
  files: Array<{ id: string; name: string }>;
  total: number;
  page: number;
  limit: number;
};

vi.mock('next/navigation', () => ({ redirect }));

vi.mock('@/lib/server/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/server/api')>();
  return { ...actual, serverApiGet };
});

vi.mock('@/lib/server/session', () => ({
  readSessionUserId: vi.fn(),
  readSessionBearer: vi.fn(),
}));

vi.mock('@/components/dashboard/DashboardFiles', () => ({
  DashboardFiles: (props: { initial: DashboardInitialFilesShape }) => {
    dashboardFilesProps(props);
    return <div data-testid="dashboard-files" />;
  },
}));

import { ServerApiError } from '@/lib/server/api';
import { readSessionBearer, readSessionUserId } from '@/lib/server/session';
import DashboardPage from '@/app/dashboard/page';

const TOKEN = 'session-token-value';
const USER_ID = 'user-1';

function filesResponse(overrides: Record<string, unknown> = {}) {
  return {
    files: [
      {
        id: 'file-a',
        name: 'Alpha canvas',
        preview: null,
        folderId: null,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-02T00:00:00.000Z',
      },
    ],
    total: 1,
    page: 1,
    limit: 20,
    ...overrides,
  };
}

async function renderPage(): Promise<void> {
  const node = await DashboardPage();
  if (!React.isValidElement(node)) throw new Error('the page returned no element');
  render(node);
}

async function redirectTarget(): Promise<string> {
  try {
    await DashboardPage();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('NEXT_REDIRECT:')) {
      return error.message.slice('NEXT_REDIRECT:'.length);
    }
    throw error;
  }
  throw new Error('the page did not redirect');
}

async function thrownBy(): Promise<unknown> {
  try {
    await DashboardPage();
  } catch (error) {
    return error;
  }
  throw new Error('the page did not throw');
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readSessionUserId).mockResolvedValue(USER_ID);
  vi.mocked(readSessionBearer).mockResolvedValue(TOKEN);
  serverApiGet.mockResolvedValue(filesResponse());
});

describe('/dashboard — who is asking', () => {
  it('sends an anonymous visitor to sign in without calling the API', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    const target = await redirectTarget();

    expect(target).toBe('/login');
    expect(serverApiGet).not.toHaveBeenCalled();
    expect(dashboardFilesProps).not.toHaveBeenCalled();
  });

  it('sends a caller with no verified token to sign in without calling the API', async () => {
    vi.mocked(readSessionBearer).mockResolvedValue(null);

    const target = await redirectTarget();

    expect(target).toBe('/login');
    expect(serverApiGet).not.toHaveBeenCalled();
    expect(dashboardFilesProps).not.toHaveBeenCalled();
  });

  it('does not look for a token when there is no user id at all', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    await redirectTarget();

    expect(readSessionBearer).not.toHaveBeenCalled();
    expect(vi.mocked(readSessionUserId).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(readSessionBearer).mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
  });

  it('consults both session readers, user id first, when a session exists', async () => {
    await renderPage();

    expect(vi.mocked(readSessionUserId).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(readSessionBearer).mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER
    );
  });

  it('redirects exactly once, and renders nothing', async () => {
    vi.mocked(readSessionUserId).mockResolvedValue(null);

    await redirectTarget();

    expect(redirect).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/login');
  });
});

describe('/dashboard — the fetch', () => {
  it('asks for an uncached response', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]?.[1].cache).toBe('no-store');
  });

  it('forwards the verified session token', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]?.[1].token).toBe(TOKEN);
  });

  it('asks for page one at the page size', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls[0]?.[0]).toBe('/files?page=1&limit=20');
  });

  it('makes exactly one upstream request', async () => {
    await renderPage();

    expect(serverApiGet).toHaveBeenCalledTimes(1);
  });

  it('seeds the island with the upstream body unchanged', async () => {
    const response = filesResponse({ total: 7, page: 1, limit: 20 });
    serverApiGet.mockResolvedValue(response);

    await renderPage();

    const props = dashboardFilesProps.mock.calls.at(-1)?.[0];
    expect(props?.initial).toBe(response);
    expect(props?.initial.files).toBe(response.files);
    expect(props?.initial.total).toBe(7);
  });

  it('renders the island for a signed-in user with no files', async () => {
    serverApiGet.mockResolvedValue(filesResponse({ files: [], total: 0 }));

    await renderPage();

    expect(redirect).not.toHaveBeenCalled();
    expect(dashboardFilesProps).toHaveBeenCalledTimes(1);
    expect(dashboardFilesProps.mock.calls.at(-1)?.[0].initial.total).toBe(0);
  });
});

describe('/dashboard — a refused request', () => {
  it.each([401, 403])('redirects to sign in on a %i', async status => {
    serverApiGet.mockRejectedValue(new ServerApiError(status, 'Not yours'));

    const target = await redirectTarget();

    expect(target).toBe('/login');
    expect(redirect).toHaveBeenCalledWith('/login');
  });

  it('does not let the upstream error escape a refusal', async () => {
    const upstream = new ServerApiError(403, 'Not yours');
    serverApiGet.mockRejectedValue(upstream);

    const thrown = await thrownBy();

    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('NEXT_REDIRECT:/login');
    expect(thrown).not.toBe(upstream);
  });

  it('renders nothing on a refusal', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(401, 'Not yours'));

    await redirectTarget();

    expect(dashboardFilesProps).not.toHaveBeenCalled();
  });
});

describe('/dashboard — an upstream failure that is not a refusal', () => {
  it.each([
    ['a 404', () => new ServerApiError(404, 'No such route')],
    ['a 500', () => new ServerApiError(500, 'Internal error')],
    ['a 503', () => new ServerApiError(503, 'Upstream down')],
    ['a transport failure', () => new TypeError('fetch failed')],
  ])(
    'propagates %s to the error boundary instead of signing the caller out',
    async (_label, makeError) => {
      serverApiGet.mockRejectedValue(makeError());

      const thrown = await thrownBy();

      expect(redirect).not.toHaveBeenCalled();
      expect((thrown as Error).message).not.toContain('NEXT_REDIRECT');
      expect(dashboardFilesProps).not.toHaveBeenCalled();
    }
  );

  it('rethrows the original failure object', async () => {
    const upstream = new ServerApiError(500, 'Internal error');
    serverApiGet.mockRejectedValue(upstream);

    const thrown = await thrownBy();

    expect(thrown).toBe(upstream);
  });

  it('propagates a failure that carries no upstream status', async () => {
    const upstream = new Error('socket hang up');
    serverApiGet.mockRejectedValue(upstream);

    const thrown = await thrownBy();

    expect(thrown).toBe(upstream);
    expect(redirect).not.toHaveBeenCalled();
  });

  it('does not retry the failed request', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(500, 'Internal error'));

    await thrownBy();

    expect(serverApiGet).toHaveBeenCalledTimes(1);
  });
});
