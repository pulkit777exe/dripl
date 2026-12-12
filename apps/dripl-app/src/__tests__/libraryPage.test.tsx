import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import LibraryPage from '@/app/library/page';
import { readShapeLibrary, saveShapeSet, shapeLibraryPrefix } from '@/app/library/shape-library';
import { BUILT_IN_SHAPES } from '@/lib/canvas-catalogue';
import { apiClient } from '@/lib/api';
import { buildDriplSceneDocument, downloadBlob } from '@/utils/export';

const mock = vi.hoisted(() => ({
  auth: { user: { id: 'account-1' } as { id: string } | null, loading: false },
  push: vi.fn(),
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => mock.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mock.push }) }));
vi.mock('@/lib/api', () => ({ apiClient: { createFile: vi.fn() } }));
vi.mock('@/utils/export', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/export')>()),
  downloadBlob: vi.fn(),
}));

const elements = BUILT_IN_SHAPES[0]!.elements;

function upload(name: string, raw: string) {
  const file = new File([raw], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => raw });
  fireEvent.change(screen.getByLabelText('Dripl drawing file'), { target: { files: [file] } });
}

beforeEach(() => {
  window.localStorage.clear();
  mock.auth.loading = false;
  mock.auth.user = { id: 'account-1' };
  mock.push.mockReset();
  vi.mocked(apiClient.createFile).mockReset();
  vi.mocked(downloadBlob).mockReset();
  vi.stubGlobal('crypto', { ...crypto, randomUUID: () => 'import-id' });
});

describe('shape library', () => {
  it('shows the built-in shapes, searchable by name or description', () => {
    render(<LibraryPage />);
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('region', { name: 'Built-in shapes' })).toBeVisible();
    expect(screen.getAllByRole('article')).toHaveLength(BUILT_IN_SHAPES.length);
    expect(screen.getByText(/add your first item/)).toBeVisible();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search library' }), {
      target: { value: ' FEEDBACK ' },
    });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article', { name: 'Note cards' })).toBeVisible();
  });

  it('imports native shapes, survives a remount, and hides those items from another account', async () => {
    const { unmount } = render(<LibraryPage />);
    upload('My diagram.dripl', JSON.stringify(buildDriplSceneDocument(elements)));
    expect(await screen.findByRole('status')).toHaveTextContent('Added My diagram');
    expect(screen.getByRole('article', { name: 'My diagram' })).toBeVisible();

    unmount();
    const { unmount: unmountSameAccount } = render(<LibraryPage />);
    expect(screen.getByRole('article', { name: 'My diagram' })).toBeVisible();
    unmountSameAccount();

    mock.auth.user = { id: 'account-2' };
    render(<LibraryPage />);
    expect(screen.queryByRole('article', { name: 'My diagram' })).toBeNull();
  });

  it('keeps existing drawings when a duplicate-ID or broken import is rejected', async () => {
    saveShapeSet(window.localStorage, shapeLibraryPrefix('account-1'), {
      id: 'original',
      name: 'Already saved',
      elements,
    });
    render(<LibraryPage />);

    upload('Invalid.dripl', JSON.stringify([elements[0], elements[0]]));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or duplicate elements');

    upload('Broken.dripl', '{malformed');
    expect(
      await screen.findByText('This file could not be read as a Dripl drawing.')
    ).toBeVisible();
    expect(screen.getByRole('article', { name: 'Already saved' })).toBeVisible();
    expect(readShapeLibrary(window.localStorage, shapeLibraryPrefix('account-1'))).toHaveLength(1);
  });

  it('reports a quota error before claiming that an import succeeded', async () => {
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('QuotaExceededError');
    });
    render(<LibraryPage />);
    upload('Not saved.dripl', JSON.stringify(elements));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this drawing');
    expect(screen.queryByRole('article', { name: 'Not saved' })).toBeNull();
    write.mockRestore();
  });

  it('copies actual paste-compatible elements and can download the same shapes as .dripl', async () => {
    const clipboard = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboard },
    });
    render(<LibraryPage />);
    const card = screen.getByRole('article', { name: 'Flowchart symbols' });

    fireEvent.click(within(card).getByRole('button', { name: 'Copy Flowchart symbols' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Paste it into any editable Dripl canvas'
    );
    expect(clipboard).toHaveBeenCalledExactlyOnceWith(JSON.stringify(elements));

    fireEvent.click(within(card).getByRole('button', { name: 'Download Flowchart symbols' }));
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(
      expect.any(Blob),
      'Flowchart symbols.dripl'
    );
  });

  it('creates a saved canvas containing the chosen shapes', async () => {
    vi.mocked(apiClient.createFile).mockResolvedValue({
      id: 'shapes-file',
      name: 'Flowchart symbols',
    });
    render(<LibraryPage />);
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Create canvas from Flowchart symbols' }))
    );
    expect(apiClient.createFile).toHaveBeenCalledExactlyOnceWith({
      name: 'Flowchart symbols',
      content: elements,
    });
    expect(mock.push).toHaveBeenCalledExactlyOnceWith('/file/shapes-file');
  });

  it('refreshes browser-local items written by another tab', async () => {
    render(<LibraryPage />);
    const prefix = shapeLibraryPrefix('account-1');
    saveShapeSet(window.localStorage, prefix, { id: 'remote', name: 'From another tab', elements });
    await act(async () =>
      window.dispatchEvent(new StorageEvent('storage', { key: prefix + 'remote' }))
    );
    expect(screen.getByRole('article', { name: 'From another tab' })).toBeVisible();
  });
});
