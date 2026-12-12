import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { CanvasContentSchema } from '@dripl/common';
import TemplatesPage from '@/app/templates/page';
import { CANVAS_TEMPLATES } from '@/lib/canvas-catalogue';
import { apiClient } from '@/lib/api';
import { downloadBlob } from '@/utils/export';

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

beforeEach(() => {
  mock.auth.user = { id: 'account-1' };
  mock.auth.loading = false;
  mock.push.mockReset();
  vi.mocked(apiClient.createFile).mockReset();
  vi.mocked(downloadBlob).mockReset();
});

describe('templates', () => {
  it('offers native editable scenes and leaves only the blank starter empty', () => {
    render(<TemplatesPage />);

    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('link', { name: 'Shape library' })).toHaveAttribute('href', '/library');
    expect(screen.getAllByRole('article')).toHaveLength(CANVAS_TEMPLATES.length);
    for (const template of CANVAS_TEMPLATES) {
      expect(CanvasContentSchema.safeParse(template.elements).success).toBe(true);
      expect(new Set(template.elements.map(element => element.id)).size).toBe(
        template.elements.length
      );
      if (template.id !== 'blank') expect(template.elements.length).toBeGreaterThan(0);
    }
  });

  it('combines case-insensitive search with the category filter', () => {
    render(<TemplatesPage />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search templates' }), {
      target: { value: ' WIREFRAMING ' },
    });
    expect(screen.getByRole('article', { name: 'Wireframe' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Planning' }));
    expect(screen.getByRole('button', { name: 'Planning' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('No templates found');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    expect(
      screen.getAllByRole('article').map(article => article.getAttribute('aria-label'))
    ).toEqual(['Mind Map', 'Kanban Board', 'User Story Map']);
  });

  it('creates one saved canvas with the chosen scene and opens the returned file', async () => {
    let finish: (file: { id: string; name: string }) => void = () => {};
    vi.mocked(apiClient.createFile).mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    render(<TemplatesPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Use Flowchart template' }));
    expect(screen.getByText('Creating…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Use Wireframe template' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use Wireframe template' }));

    expect(apiClient.createFile).toHaveBeenCalledExactlyOnceWith({
      name: 'Flowchart',
      content: CANVAS_TEMPLATES.find(template => template.id === 'flowchart')?.elements,
    });
    await act(async () => finish({ id: 'file-1', name: 'Flowchart' }));
    expect(mock.push).toHaveBeenCalledExactlyOnceWith('/file/file-1');
  });

  it('creates a genuinely empty saved canvas from the blank starter', async () => {
    vi.mocked(apiClient.createFile).mockResolvedValue({ id: 'blank-file', name: 'Blank Canvas' });
    render(<TemplatesPage />);
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Use Blank Canvas template' }))
    );
    expect(apiClient.createFile).toHaveBeenCalledExactlyOnceWith({
      name: 'Blank Canvas',
      content: [],
    });
    expect(mock.push).toHaveBeenCalledExactlyOnceWith('/file/blank-file');
  });

  it('lets a guest download native drawing data and returns to the catalogue after login', () => {
    mock.auth.user = null;
    render(<TemplatesPage />);
    const card = screen.getByRole('article', { name: 'Flowchart' });
    fireEvent.click(within(card).getByRole('button', { name: 'Download Flowchart' }));
    expect(downloadBlob).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'flowchart.dripl');

    fireEvent.click(within(card).getByRole('button', { name: 'Use Flowchart template' }));
    expect(mock.push).toHaveBeenCalledExactlyOnceWith('/login?next=%2Ftemplates');
    expect(apiClient.createFile).not.toHaveBeenCalled();
  });

  it('reports a creation failure and lets the user retry', async () => {
    vi.mocked(apiClient.createFile).mockRejectedValueOnce(new Error('Canvas limit reached'));
    render(<TemplatesPage />);
    const button = screen.getByRole('button', { name: 'Use Flowchart template' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Canvas limit reached');
    expect(button).toBeEnabled();
    expect(mock.push).not.toHaveBeenCalled();
  });
});
