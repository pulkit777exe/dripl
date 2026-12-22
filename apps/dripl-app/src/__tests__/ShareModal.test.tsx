import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ShareModal } from '@/components/canvas/ShareModal';
import { apiClient } from '@/lib/api';

function makeFileId() {
  return 'file-1';
}

function mockShareResponse(url = 'https://dripl.test/share/tok-abc#key=server-key') {
  return vi.spyOn(apiClient, 'shareFile').mockResolvedValue({
    token: 'tok-abc',
    permission: 'view',
    expiresAt: null,
    shareUrl: url,
  });
}

describe('ShareModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(apiClient, 'listFileRecipients').mockResolvedValue({ recipients: [] });
  });

  it('lets only the owner grant and remove direct access', async () => {
    const user = userEvent.setup();
    const recipient = { id: 'recipient-1', name: 'Recipient', email: 'recipient@example.test' };
    const grant = vi.spyOn(apiClient, 'grantFileRecipient').mockResolvedValue({ recipient });
    const revoke = vi.spyOn(apiClient, 'revokeFileRecipient').mockResolvedValue();
    render(<ShareModal isOpen onClose={() => {}} fileId="file-1" canRevokeShare />);
    await user.type(screen.getByLabelText('Recipient email'), recipient.email);
    await user.click(screen.getByRole('button', { name: 'Grant access' }));
    expect(
      await screen.findByText(`${recipient.email} can now view this canvas.`)
    ).toBeInTheDocument();
    expect(grant).toHaveBeenCalledWith('file-1', recipient.email);
    await user.click(screen.getByRole('button', { name: `Remove access for ${recipient.email}` }));
    expect(await screen.findByText(`Access removed for ${recipient.email}.`)).toBeInTheDocument();
    expect(revoke).toHaveBeenCalledWith('file-1', recipient.id);
    expect(
      screen.queryByRole('button', { name: `Remove access for ${recipient.email}` })
    ).not.toBeInTheDocument();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the heading and the permission chooser when open', () => {
    render(<ShareModal isOpen onClose={() => {}} fileId={makeFileId()} onCollaborate={vi.fn()} />);
    expect(screen.getByRole('heading', { name: /share/i })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: /who can open this link/i })).toBeInTheDocument();
  });

  it('does not render the shareable URL until the user clicks the share button', () => {
    render(<ShareModal isOpen onClose={() => {}} fileId={makeFileId()} onCollaborate={vi.fn()} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('switches the underlying permission when the radio changes', async () => {
    const user = userEvent.setup();
    render(<ShareModal isOpen onClose={() => {}} fileId={makeFileId()} onCollaborate={vi.fn()} />);

    expect(screen.getByRole('radio', { name: /view only/i })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: /can edit/i }));
    expect(screen.getByRole('radio', { name: /can edit/i })).toBeChecked();
    expect(screen.getByRole('radio', { name: /view only/i })).not.toBeChecked();
  });

  it('reports the file id and default permission to the owner-scoped share API', async () => {
    const user = userEvent.setup();
    const shareFile = mockShareResponse();

    render(<ShareModal isOpen onClose={() => {}} fileId={makeFileId()} onCollaborate={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(shareFile).toHaveBeenCalledWith('file-1', { permission: 'view' }));
  });

  it('sends the new permission when the user changes it before sharing', async () => {
    const user = userEvent.setup();
    const shareFile = mockShareResponse('https://dripl.test/share/tok-edit#key=server-key');

    render(<ShareModal isOpen onClose={() => {}} fileId={makeFileId()} onCollaborate={vi.fn()} />);

    await user.click(screen.getByRole('radio', { name: /can edit/i }));
    await user.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(shareFile).toHaveBeenCalledWith('file-1', { permission: 'edit' }));
  });

  it('shows the durable URL returned by the share service', async () => {
    const user = userEvent.setup();
    mockShareResponse();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });

    render(<ShareModal isOpen onClose={() => {}} fileId="file-1" onCollaborate={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => {
      const input = screen.getByRole('textbox', { name: /shareable link/i }) as HTMLInputElement;
      expect(input.value).toBe('https://dripl.test/share/tok-abc#key=server-key');
    });
  });

  it('shows when the generated link expires', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'shareFile').mockResolvedValue({
      token: 'tok-abc',
      permission: 'view',
      expiresAt: '2030-01-01T00:00:00.000Z',
      shareUrl: 'https://dripl.test/share/tok-abc#key=server-key',
    });

    render(<ShareModal isOpen onClose={() => {}} fileId="file-1" onCollaborate={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /^share$/i }));
    expect(await screen.findByText(/expires on/i)).toBeInTheDocument();
  });

  it('lets the owner revoke link access and clears the copied link after confirmation', async () => {
    const user = userEvent.setup();
    const revoke = vi.spyOn(apiClient, 'revokeShare').mockResolvedValue();
    mockShareResponse();

    render(<ShareModal isOpen onClose={() => {}} fileId="file-1" canRevokeShare />);
    await user.click(screen.getByRole('button', { name: /^share$/i }));
    expect(await screen.findByRole('textbox', { name: /shareable link/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /turn off link sharing/i }));
    expect(revoke).not.toHaveBeenCalled();
    expect(screen.getByText(/existing links .* will stop working/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /turn off link sharing/i }));
    expect(revoke).toHaveBeenCalledWith('file-1');
    expect(await screen.findByRole('status')).toHaveTextContent('Link sharing is off.');
    expect(screen.queryByRole('textbox', { name: /shareable link/i })).not.toBeInTheDocument();
  });

  it('keeps the link available if the share service rejects revocation', async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, 'revokeShare').mockRejectedValue(new Error('Unavailable'));
    mockShareResponse();

    render(<ShareModal isOpen onClose={() => {}} fileId="file-1" canRevokeShare />);
    await user.click(screen.getByRole('button', { name: /^share$/i }));
    expect(await screen.findByRole('textbox', { name: /shareable link/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /turn off link sharing/i }));
    await user.click(screen.getByRole('button', { name: /turn off link sharing/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not turn off link sharing.');
    expect(screen.getByRole('textbox', { name: /shareable link/i })).toBeInTheDocument();
  });
});
