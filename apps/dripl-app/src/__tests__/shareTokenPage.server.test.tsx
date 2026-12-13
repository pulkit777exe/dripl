import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';

const notFound = vi.hoisted(() => {
  const sentinel = new Error('NEXT_NOT_FOUND');
  return vi.fn((): never => {
    throw sentinel;
  });
});

const serverApiGet = vi.hoisted(() =>
  vi.fn<
    (
      path: string,
      options: { token: string | null; cache: 'no-store'; signal?: AbortSignal }
    ) => Promise<unknown>
  >()
);

const routeProps = vi.hoisted(() =>
  vi.fn<
    (props: {
      token: string;
      share: {
        file: { id: string; name: string; updatedAt: string };
        permission: 'view' | 'edit';
        encryptedPayload: { iv: string; data: string } | null;
        elements: unknown[] | null;
      };
    }) => void
  >()
);

vi.mock('next/navigation', () => ({ notFound }));

vi.mock('@/lib/server/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/server/api')>();
  return { ...actual, serverApiGet };
});

vi.mock('@/components/canvas/SharedCanvasRoute', () => ({
  SharedCanvasRoute: (props: Parameters<typeof routeProps>[0]) => {
    routeProps(props);
    return <div data-testid="shared-canvas-route" />;
  },
}));

import { ServerApiError } from '@/lib/server/api';
import SharedCanvasPage from '@/app/share/[token]/page';
import type { SharedFileResponse } from '@/lib/api';

const TOKEN = 'K7xQm2pR9tZ4vLbN6hJd1sWc';

function share(overrides: Partial<SharedFileResponse> = {}): SharedFileResponse {
  return {
    file: {
      id: 'file-1',
      name: 'Q3 architecture',
      updatedAt: '2026-02-03T10:00:00.000Z',
    },
    permission: 'view',
    encryptedPayload: null,
    elements: [{ id: 'shared-1', type: 'ellipse' }],
    ...overrides,
  };
}

async function renderPage(token = TOKEN): Promise<void> {
  const node = await SharedCanvasPage({ params: Promise.resolve({ token }) });
  if (!React.isValidElement(node)) throw new Error('the page returned no element');
  render(node);
}

async function thrownBy(token = TOKEN): Promise<unknown> {
  try {
    await SharedCanvasPage({ params: Promise.resolve({ token }) });
  } catch (error) {
    return error;
  }
  throw new Error('the page did not throw');
}

async function refusedWith(_error: unknown): Promise<boolean> {
  try {
    await SharedCanvasPage({ params: Promise.resolve({ token: TOKEN }) });
  } catch (thrown) {
    return thrown === NOT_FOUND_THROWN;
  }
  return false;
}

const NOT_FOUND_THROWN = (() => {
  try {
    notFound();
  } catch (error) {
    return error;
  }
  throw new Error('the notFound stub did not throw');
})();

beforeEach(() => {
  vi.clearAllMocks();
  serverApiGet.mockResolvedValue(share());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('/share/[token] — a working link', () => {
  it('renders the shared scene for a valid token', async () => {
    await renderPage();

    expect(routeProps).toHaveBeenCalledTimes(1);
    expect(routeProps.mock.calls.at(-1)?.[0].share.file.name).toBe('Q3 architecture');
  });

  it('hands the client the raw token while the API path carries the encoded one', async () => {
    const token = 'a token with spaces/and#hashes';

    await renderPage(token);

    expect(routeProps.mock.calls.at(-1)?.[0].token).toBe(token);
    expect(serverApiGet.mock.calls.at(-1)?.[0]).toBe(`/share/${encodeURIComponent(token)}`);
  });

  it('makes the call anonymously, with no session token', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls.at(-1)?.[1].token).toBeNull();
  });

  it('asks for an uncached response', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls.at(-1)?.[1].cache).toBe('no-store');
  });

  it('resolves the token exactly once', async () => {
    await renderPage();

    expect(serverApiGet).toHaveBeenCalledTimes(1);
  });

  it('passes the upstream payload across unchanged', async () => {
    const response = share({
      permission: 'edit',
      encryptedPayload: { iv: 'iv-value', data: 'cipher' },
      elements: null,
    });
    serverApiGet.mockResolvedValue(response);

    await renderPage();

    const props = routeProps.mock.calls.at(-1)?.[0];
    expect(props?.share).toBe(response);
    expect(props?.share.file).toBe(response.file);
    expect(props?.share.permission).toBe('edit');
    expect(props?.share.encryptedPayload).toBe(response.encryptedPayload);
  });

  it('hands over an encrypted share without losing the ciphertext', async () => {
    const response = share({
      permission: 'view',
      encryptedPayload: { iv: 'aes-iv', data: 'aes-ciphertext' },
      elements: null,
    });
    serverApiGet.mockResolvedValue(response);

    await renderPage();

    expect(routeProps.mock.calls.at(-1)?.[0].share.encryptedPayload).toEqual({
      iv: 'aes-iv',
      data: 'aes-ciphertext',
    });
  });
});

describe('/share/[token] — the token in the path', () => {
  it('cannot be made to escape the share route', async () => {
    const hostile = '../../files?all=true#fragment';

    await renderPage(hostile);

    const path = serverApiGet.mock.calls.at(-1)?.[0] ?? '';
    expect(path).toBe(`/share/${encodeURIComponent(hostile)}`);
    expect(path).not.toContain('../');
    expect(path).not.toContain('?');
    expect(path).not.toContain('#');
    expect(path).not.toContain('/files');
  });

  it('leaves an opaque token untouched in the path', async () => {
    await renderPage();

    expect(serverApiGet.mock.calls.at(-1)?.[0]).toBe(`/share/${TOKEN}`);
  });
});

describe('/share/[token] — a link that does not work', () => {
  it.each([404, 410])('renders the not-found on a %i', async status => {
    serverApiGet.mockRejectedValue(new ServerApiError(status, 'No such share'));

    expect(await refusedWith(new ServerApiError(status, 'No such share'))).toBe(true);
    expect(notFound).toHaveBeenCalledTimes(1);
    expect(routeProps).not.toHaveBeenCalled();
  });

  it('does not let the upstream refusal escape as an error', async () => {
    const upstream = new ServerApiError(404, 'No such share');
    serverApiGet.mockRejectedValue(upstream);

    const thrown = await thrownBy();

    expect(thrown).not.toBe(upstream);
    expect((thrown as Error).message).toBe('NEXT_NOT_FOUND');
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it('asks the API before refusing, rather than refusing blind', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(404, 'No such share'));

    await thrownBy();

    expect(serverApiGet).toHaveBeenCalledTimes(1);
    expect(serverApiGet.mock.calls.at(-1)?.[0]).toBe(`/share/${TOKEN}`);
  });

  it('does not disguise a 403 as a dead link', async () => {
    const upstream = new ServerApiError(403, 'Forbidden');
    serverApiGet.mockRejectedValue(upstream);

    const thrown = await thrownBy();

    expect(notFound).not.toHaveBeenCalled();
    expect(thrown).toBe(upstream);
    expect(routeProps).not.toHaveBeenCalled();
  });
});

describe('/share/[token] — an upstream failure that is not a dead link', () => {
  it.each([
    ['a 500', () => new ServerApiError(500, 'Internal error')],
    ['a 502', () => new ServerApiError(502, 'Bad gateway')],
    ['a 429', () => new ServerApiError(429, 'Too many requests')],
    ['a transport failure', () => new TypeError('fetch failed')],
  ])(
    'propagates %s to the error boundary instead of rendering a dead link',
    async (_label, makeError) => {
      const upstream = makeError();
      serverApiGet.mockRejectedValue(upstream);

      const thrown = await thrownBy();

      expect(notFound).not.toHaveBeenCalled();
      expect(thrown).toBe(upstream);
      expect(routeProps).not.toHaveBeenCalled();
    }
  );

  it('does not retry the failed lookup', async () => {
    serverApiGet.mockRejectedValue(new ServerApiError(500, 'Internal error'));

    await thrownBy();

    expect(serverApiGet).toHaveBeenCalledTimes(1);
  });

  it('hands an empty body to the route rather than inventing a scene', async () => {
    serverApiGet.mockResolvedValue(undefined);

    await renderPage();

    expect(routeProps).toHaveBeenCalledTimes(1);
    expect(routeProps.mock.calls.at(-1)?.[0].share).toBeUndefined();
  });
});

describe('/share/[token] — the token does not escape into a log', () => {
  it('writes the token nowhere on a successful resolution', async () => {
    const levels = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );

    await renderPage();

    for (const spy of levels) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(TOKEN);
      }
    }
  });

  it('writes the token nowhere when the link is refused', async () => {
    const levels = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );
    serverApiGet.mockRejectedValue(new ServerApiError(410, 'Share link expired'));

    await thrownBy();

    expect(notFound).toHaveBeenCalledTimes(1);
    for (const spy of levels) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(TOKEN);
      }
    }
  });

  it('keeps the token out of the rendered markup', async () => {
    const { container } = render(
      (await SharedCanvasPage({ params: Promise.resolve({ token: TOKEN }) })) as React.ReactElement
    );

    expect(container.textContent).not.toContain(TOKEN);
    expect(container.innerHTML).not.toContain(TOKEN);
    expect(routeProps.mock.calls.at(-1)?.[0].token).toBe(TOKEN);
  });
});
