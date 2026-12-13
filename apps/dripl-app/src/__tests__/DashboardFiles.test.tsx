import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DashboardFiles, type DashboardInitialFiles } from '@/components/dashboard/DashboardFiles';
import type { apiClient, FileSummary } from '@/lib/api';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const api = vi.hoisted(() => ({
  listFiles: vi.fn<typeof apiClient.listFiles>(),
  createFile: vi.fn<typeof apiClient.createFile>(),
  updateFile: vi.fn<typeof apiClient.updateFile>(),
  deleteFile: vi.fn<typeof apiClient.deleteFile>(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/api', () => ({ apiClient: api }));

const ALPHA = 'file-a';
const BETA = 'file-b';

function file(id: string, name: string): FileSummary {
  return {
    id,
    name,
    preview: null,
    folderId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

function pageOf(files: FileSummary[], total: number, pageNumber = 1) {
  return { files, total, page: pageNumber, limit: 20, nextCursor: null };
}

function renderDashboard(initial: Partial<DashboardInitialFiles> = {}) {
  const data: DashboardInitialFiles = {
    files: [file(ALPHA, 'Alpha canvas'), file(BETA, 'Beta canvas')],
    total: 2,
    page: 1,
    limit: 20,
    ...initial,
  };
  return render(<DashboardFiles initial={data} />);
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

async function settle(): Promise<void> {
  await act(async () => {});
}

const searchBox = () => screen.getByPlaceholderText('Search files...');

const newCanvasButton = () => screen.getByRole('button', { name: /new canvas/i });

const row = (name: string) => screen.getByRole('link', { name: new RegExp(name, 'i') });

function rowMenuButton(name: string): HTMLElement {
  const [button] = within(row(name)).queryAllByRole('button');
  if (!button) throw new Error(`row "${name}" rendered no action button`);
  return button;
}

function pagerButton(index: 0 | 1): HTMLElement {
  const [indicator] = screen.queryAllByText(/page \d+ of \d+/i);
  const pager = indicator?.parentElement;
  if (!pager) throw new Error('pager not rendered');
  const [button] = within(pager).queryAllByRole('button').slice(index);
  if (!button) throw new Error(`pager button ${index} not found`);
  return button;
}

async function openDeleteConfirmation(name: string): Promise<HTMLElement> {
  fireEvent.click(rowMenuButton(name));
  fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
  const heading = screen.getByRole('heading', { name: /^delete canvas$/i });
  const modal = heading.closest('.t-modal');
  if (!(modal instanceof HTMLElement)) throw new Error('confirmation not rendered');
  return modal;
}

async function deleteRow(name: string): Promise<void> {
  const modal = await openDeleteConfirmation(name);
  fireEvent.click(within(modal).getByRole('button', { name: /^delete$/i }));
  await settle();
  await advance(200);
}

function renameRow(name: string, nextName: string): void {
  fireEvent.click(rowMenuButton(name));
  fireEvent.click(screen.getByRole('button', { name: /^rename$/i }));
  fireEvent.change(screen.getByDisplayValue(name), { target: { value: nextName } });
  fireEvent.keyDown(screen.getByDisplayValue(nextName), { key: 'Enter' });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  api.listFiles.mockResolvedValue(pageOf([], 0));
});

describe('DashboardFiles — seeding', () => {
  it('never re-requests the page the server already rendered', async () => {
    renderDashboard();

    await advance(1_000);

    expect(api.listFiles).not.toHaveBeenCalled();
  });

  it('renders the seeded rows straight away', () => {
    renderDashboard();

    expect(row('Alpha canvas')).toHaveAttribute('href', `/file/${ALPHA}`);
    expect(row('Beta canvas')).toHaveAttribute('href', `/file/${BETA}`);
    expect(screen.getByText('(2)')).toBeInTheDocument();
  });
});

describe('DashboardFiles — search', () => {
  it('waits out the debounce before querying', async () => {
    renderDashboard();

    fireEvent.change(searchBox(), { target: { value: 'alpha' } });
    await advance(249);
    expect(api.listFiles).not.toHaveBeenCalled();

    await advance(1);
    expect(api.listFiles).toHaveBeenCalledTimes(1);
  });

  it('sends the trimmed term against page one', async () => {
    renderDashboard();

    fireEvent.change(searchBox(), { target: { value: '  Alpha  ' } });
    await advance(250);

    expect(api.listFiles).toHaveBeenCalledWith({ search: 'Alpha', page: 1, limit: 20 });
  });

  it('collapses a burst of keystrokes into a single request', async () => {
    renderDashboard();

    for (const term of ['a', 'al', 'alp', 'alph', 'alpha']) {
      fireEvent.change(searchBox(), { target: { value: term } });
      await advance(100);
    }
    await advance(250);

    expect(api.listFiles).toHaveBeenCalledTimes(1);
    expect(api.listFiles).toHaveBeenLastCalledWith({ search: 'alpha', page: 1, limit: 20 });
  });

  it('treats a whitespace-only query as no filter', async () => {
    renderDashboard();

    fireEvent.change(searchBox(), { target: { value: '   ' } });
    await advance(250);

    expect(api.listFiles).toHaveBeenCalledWith({ search: undefined, page: 1, limit: 20 });
  });

  it('shows the empty state when the query matches nothing', async () => {
    api.listFiles.mockResolvedValue(pageOf([], 0));
    renderDashboard();

    fireEvent.change(searchBox(), { target: { value: 'nothing matches' } });
    await advance(250);
    await settle();

    expect(screen.getByText(/no canvases match/i)).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('ignores an older result as soon as the user changes the search', async () => {
    let resolveFirst: (value: ReturnType<typeof pageOf>) => void = () => {};
    api.listFiles.mockReturnValueOnce(
      new Promise(resolve => {
        resolveFirst = resolve;
      })
    );
    api.listFiles.mockResolvedValueOnce(pageOf([file(BETA, 'Beta canvas')], 1));
    renderDashboard();

    fireEvent.change(searchBox(), { target: { value: 'alpha' } });
    await advance(250);
    fireEvent.change(searchBox(), { target: { value: 'beta' } });
    await advance(250);
    await act(async () => resolveFirst(pageOf([file(ALPHA, 'Alpha canvas')], 1)));

    expect(row('Beta canvas')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /alpha canvas/i })).not.toBeInTheDocument();
  });

  it('returns to page one when a search runs from a later page', async () => {
    api.listFiles.mockImplementation(params =>
      Promise.resolve(pageOf([file(ALPHA, 'Alpha canvas')], 45, params?.page ?? 1))
    );
    renderDashboard({ total: 45 });

    fireEvent.click(pagerButton(1));
    await settle();
    expect(screen.getByText(/page 2 of 3/i)).toBeInTheDocument();

    fireEvent.change(searchBox(), { target: { value: 'alpha' } });
    await advance(250);

    expect(api.listFiles).toHaveBeenLastCalledWith({ search: 'alpha', page: 1, limit: 20 });
  });

  it('adopts the page the server answered with, not the one requested', async () => {
    api.listFiles.mockResolvedValue(pageOf([file(ALPHA, 'Alpha canvas')], 45, 1));
    renderDashboard({ total: 45 });
    expect(screen.getByText(/page 1 of 3/i)).toBeInTheDocument();

    fireEvent.click(pagerButton(1));
    await settle();

    expect(api.listFiles).toHaveBeenLastCalledWith({ search: undefined, page: 2, limit: 20 });
    expect(screen.getByText(/page 1 of 3/i)).toBeInTheDocument();
    expect(pagerButton(0)).toBeDisabled();
  });
});

describe('DashboardFiles — pagination', () => {
  it('keeps the current page when loading the next page fails and offers a retry', async () => {
    api.listFiles.mockRejectedValueOnce(new Error('network'));
    renderDashboard({ total: 45 });

    fireEvent.click(pagerButton(1));
    await settle();

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load files');
    expect(screen.getByText(/page 1 of 3/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading files' }));
    await settle();
    expect(api.listFiles).toHaveBeenLastCalledWith({ search: undefined, page: 2, limit: 20 });
  });
  it('carries the active query into the next page request', async () => {
    api.listFiles.mockResolvedValue(pageOf([file(ALPHA, 'Alpha canvas')], 45, 1));
    renderDashboard({ total: 45 });

    fireEvent.change(searchBox(), { target: { value: 'alpha' } });
    await advance(250);
    await settle();

    fireEvent.click(pagerButton(1));
    await settle();

    expect(api.listFiles).toHaveBeenLastCalledWith({ search: 'alpha', page: 2, limit: 20 });
  });

  it('advances the indicator and the rows together', async () => {
    api.listFiles.mockResolvedValue(pageOf([file(BETA, 'Beta canvas')], 45, 2));
    renderDashboard({ total: 45 });

    fireEvent.click(pagerButton(1));
    await settle();

    expect(screen.getByText(/page 2 of 3/i)).toBeInTheDocument();
    expect(row('Beta canvas')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /alpha canvas/i })).not.toBeInTheDocument();
  });
});

describe('DashboardFiles — create', () => {
  it('announces the new file to the rest of the app', async () => {
    api.createFile.mockResolvedValue({ id: 'new-file', name: 'Untitled canvas' });
    const onFilesChanged = vi.fn();
    window.addEventListener('dripl:files-changed', onFilesChanged);
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();

    expect(api.createFile).toHaveBeenCalledWith({ name: 'Untitled canvas', content: [] });
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener('dripl:files-changed', onFilesChanged);
  });

  it('routes the local-canvas action to the local editor', () => {
    renderDashboard();

    fireEvent.click(screen.getByRole('button', { name: /open local canvas/i }));

    expect(router.push).toHaveBeenCalledWith('/canvas');
    expect(api.createFile).not.toHaveBeenCalled();
  });

  it('navigates to the canvas it created', async () => {
    api.createFile.mockResolvedValue({ id: 'new-file', name: 'Untitled canvas' });
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();

    expect(router.push).toHaveBeenCalledWith('/file/new-file');
  });

  it('creates only one file for two same-tick clicks', async () => {
    api.createFile.mockResolvedValue({ id: 'new-file', name: 'Untitled canvas' });
    renderDashboard();

    act(() => {
      newCanvasButton().click();
      newCanvasButton().click();
    });
    await settle();

    expect(api.createFile).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('allows a retry after a failed create', async () => {
    api.createFile.mockRejectedValueOnce(new Error('quota exceeded'));
    api.createFile.mockResolvedValueOnce({ id: 'second', name: 'Untitled canvas' });
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();
    expect(screen.getByText('quota exceeded')).toBeInTheDocument();

    fireEvent.click(newCanvasButton());
    await settle();

    expect(api.createFile).toHaveBeenCalledTimes(2);
    expect(router.push).toHaveBeenCalledWith('/file/second');
  });

  it('surfaces a rejected create and leaves the list untouched', async () => {
    api.createFile.mockRejectedValue(new Error('quota exceeded'));
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();

    expect(screen.getByText('quota exceeded')).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
    expect(row('Alpha canvas')).toBeInTheDocument();
    expect(row('Beta canvas')).toBeInTheDocument();
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    api.createFile.mockRejectedValue('kaboom');
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();

    expect(screen.getByText('Failed to create canvas')).toBeInTheDocument();
  });

  it('disables the create button while the request is in flight', async () => {
    let settleCreate: (value: { id: string; name: string }) => void = () => {};
    api.createFile.mockReturnValue(
      new Promise<{ id: string; name: string }>(resolve => {
        settleCreate = resolve;
      })
    );
    renderDashboard();

    fireEvent.click(newCanvasButton());
    await settle();
    expect(newCanvasButton()).toBeDisabled();
    expect(newCanvasButton()).toHaveTextContent(/creating/i);

    settleCreate({ id: 'new-file', name: 'Untitled canvas' });
    await settle();
    expect(newCanvasButton()).toBeEnabled();
  });
});

describe('DashboardFiles — delete', () => {
  it('removes the deleted row and decrements the count', async () => {
    api.deleteFile.mockResolvedValue(undefined);
    const onFilesChanged = vi.fn();
    window.addEventListener('dripl:files-changed', onFilesChanged);
    renderDashboard();

    await deleteRow('Alpha canvas');

    expect(api.deleteFile).toHaveBeenCalledWith(ALPHA);
    expect(screen.queryByRole('link', { name: /alpha canvas/i })).not.toBeInTheDocument();
    expect(row('Beta canvas')).toBeInTheDocument();
    expect(screen.getByText('(1)')).toBeInTheDocument();
    expect(onFilesChanged).toHaveBeenCalledTimes(1);
    window.removeEventListener('dripl:files-changed', onFilesChanged);
  });

  it('keeps the row when the server refuses the delete', async () => {
    api.deleteFile.mockRejectedValue(new Error('Forbidden'));
    const onFilesChanged = vi.fn();
    window.addEventListener('dripl:files-changed', onFilesChanged);
    renderDashboard();

    await deleteRow('Alpha canvas');

    expect(row('Alpha canvas')).toBeInTheDocument();
    expect(screen.getByText('(2)')).toBeInTheDocument();
    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(onFilesChanged).not.toHaveBeenCalled();
    window.removeEventListener('dripl:files-changed', onFilesChanged);
  });

  it('falls through to the first-canvas empty state once the last row is gone', async () => {
    api.deleteFile.mockResolvedValue(undefined);
    renderDashboard({ files: [file(ALPHA, 'Alpha canvas')], total: 1 });

    await deleteRow('Alpha canvas');

    expect(screen.getByText(/no canvases yet/i)).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('lets the user retry a delete that the server refused', async () => {
    api.deleteFile.mockRejectedValueOnce(new Error('Forbidden'));
    api.deleteFile.mockResolvedValueOnce(undefined);
    renderDashboard();

    await deleteRow('Alpha canvas');
    expect(screen.getByText('Forbidden')).toBeInTheDocument();

    await deleteRow('Alpha canvas');

    expect(api.deleteFile).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('link', { name: /alpha canvas/i })).not.toBeInTheDocument();
  });

  it('keeps deleting after one has already succeeded', async () => {
    api.deleteFile.mockResolvedValue(undefined);
    renderDashboard();

    await deleteRow('Alpha canvas');
    await deleteRow('Beta canvas');

    expect(api.deleteFile).toHaveBeenNthCalledWith(1, ALPHA);
    expect(api.deleteFile).toHaveBeenNthCalledWith(2, BETA);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });

  it('falls back to a readable message for a non-Error delete rejection', async () => {
    api.deleteFile.mockRejectedValue(42);
    renderDashboard();

    await deleteRow('Alpha canvas');

    expect(screen.getByText('Failed to delete canvas')).toBeInTheDocument();
    expect(row('Alpha canvas')).toBeInTheDocument();
  });
});

describe('DashboardFiles — rename', () => {
  it('renames only the targeted row', async () => {
    api.updateFile.mockResolvedValue({ file: file(ALPHA, 'Alpha renamed') });
    renderDashboard();

    renameRow('Alpha canvas', 'Alpha renamed');
    await settle();

    expect(api.updateFile).toHaveBeenCalledWith(ALPHA, { name: 'Alpha renamed' });
    expect(row('Alpha renamed')).toBeInTheDocument();
    expect(row('Beta canvas')).toBeInTheDocument();
  });

  it('leaves the old name in place when the rename is refused', async () => {
    api.updateFile.mockRejectedValue(new Error('Name taken'));
    renderDashboard();

    renameRow('Alpha canvas', 'Alpha renamed');
    await settle();

    expect(screen.getByText('Name taken')).toBeInTheDocument();
    expect(screen.getByText('Alpha canvas')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Alpha renamed')).not.toBeInTheDocument();
  });

  it('falls back to a readable message for a non-Error rename rejection', async () => {
    api.updateFile.mockRejectedValue('nope');
    renderDashboard();

    renameRow('Alpha canvas', 'Alpha renamed');
    await settle();

    expect(screen.getByText('Failed to rename canvas')).toBeInTheDocument();
    expect(screen.getByText('Alpha canvas')).toBeInTheDocument();
  });

  it('clears an earlier failure banner when the next action succeeds', async () => {
    api.deleteFile.mockRejectedValue(new Error('Forbidden'));
    api.updateFile.mockResolvedValue({ file: file(BETA, 'Beta renamed') });
    renderDashboard();

    await deleteRow('Alpha canvas');
    expect(screen.getByText('Forbidden')).toBeInTheDocument();

    renameRow('Beta canvas', 'Beta renamed');
    await settle();

    expect(screen.queryByText('Forbidden')).not.toBeInTheDocument();
  });
});

describe('DashboardFiles — empty state', () => {
  it('offers a working create action on an empty account', async () => {
    api.createFile.mockResolvedValue({ id: 'first', name: 'Untitled canvas' });
    renderDashboard({ files: [], total: 0 });

    expect(screen.getByText(/no canvases yet/i)).toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /create your first canvas/i }));
    await settle();

    expect(api.createFile).toHaveBeenCalledTimes(1);
  });

  it('does not show an error banner on a fresh empty account', () => {
    renderDashboard({ files: [], total: 0 });

    expect(screen.getByText(/no canvases yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/failed to/i)).not.toBeInTheDocument();
  });
});
