import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShareModal } from '@/components/canvas/ShareModal';
import { apiClient } from '@/lib/api';
import type { SharePermission } from '@/hooks/useShareLink';
import type { ComponentProps } from 'react';


type ShareModalProps = ComponentProps<typeof ShareModal>;

const SHARE_URL = 'https://dripl.test/share/tok-abc#key=server-key';

function renderModal(overrides: Partial<ShareModalProps> = {}) {
  const props: ShareModalProps = {
    isOpen: true,
    onClose: vi.fn(),
    fileId: 'file-1',
    ...overrides,
  };
  const utils = render(<ShareModal {...props} />);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  return { ...utils, props };
}

function mockShare(url: string = SHARE_URL) {
  return vi.spyOn(apiClient, 'shareFile').mockResolvedValue({
    token: 'tok-abc',
    permission: 'view',
    expiresAt: null,
    shareUrl: url,
  });
}

function stallShare() {
  return vi.spyOn(apiClient, 'shareFile').mockReturnValue(new Promise(() => {}));
}

function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  return writeText;
}

async function generateLink(permission: SharePermission = 'view') {
  mockShare();
  const result = renderModal();
  const editRadio = screen.getByRole('radio', { name: /can edit/i });
  if (permission === 'edit') fireEvent.click(editRadio);
  fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: /shareable link/i })).toBeInTheDocument()
  );
  return result;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ShareModal collaborating layout', () => {
  it('replaces the share and collaborate pair with Stop Collaboration', () => {
    renderModal({ isCollaborating: true, roomId: 'room-9' });

    expect(screen.getByRole('button', { name: /stop collaboration/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^share$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^collaborate$/i })).not.toBeInTheDocument();
  });

  it('hides the permission chooser while collaborating', () => {
    renderModal({ isCollaborating: true, roomId: 'room-9' });

    expect(
      screen.queryByRole('radiogroup', { name: /who can open this link/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText(/share the link below/i)).toBeInTheDocument();
  });

  it('stops the session and then closes the modal', () => {
    const onStopCollaboration = vi.fn();
    const onClose = vi.fn();
    renderModal({ isCollaborating: true, roomId: 'room-9', onStopCollaboration, onClose });

    fireEvent.click(screen.getByRole('button', { name: /stop collaboration/i }));

    expect(onStopCollaboration).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still closes when no stop callback was supplied', () => {
    const onClose = vi.fn();
    renderModal({ isCollaborating: true, roomId: 'room-9', onClose });

    fireEvent.click(screen.getByRole('button', { name: /stop collaboration/i }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lists every collaborator and pluralises the count', () => {
    renderModal({
      isCollaborating: true,
      roomId: 'room-9',
      collaborators: [
        { userId: 'u1', userName: 'Ada', color: '#E8462A' },
        { userId: 'u2', userName: 'Grace', color: '#1971C2' },
      ],
    });

    expect(screen.getByText('2 collaborators')).toBeInTheDocument();
    expect(screen.getByText('Ada')).toBeInTheDocument();
    expect(screen.getByText('Grace')).toBeInTheDocument();
  });

  it('uses the singular label for exactly one collaborator', () => {
    renderModal({
      isCollaborating: true,
      roomId: 'room-9',
      collaborators: [{ userId: 'u1', userName: 'Ada', color: '#E8462A' }],
    });

    expect(screen.getByText('1 collaborator')).toBeInTheDocument();
    expect(screen.queryByText('1 collaborators')).not.toBeInTheDocument();
  });

  it('omits the roster block entirely when nobody else has joined', () => {
    renderModal({ isCollaborating: true, roomId: 'room-9', collaborators: [] });

    expect(screen.queryByText(/collaborator/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stop collaboration/i })).toBeInTheDocument();
  });

  it('derives the collaboration link from the live origin and the room id', () => {
    renderModal({ isCollaborating: true, roomId: 'room-9' });

    const input = screen.getByRole('textbox', { name: /collaboration link/i }) as HTMLInputElement;
    expect(input.value).toBe(`${window.location.origin}/canvas/room-9`);
    expect(input).toHaveAttribute('readonly');
  });

  it('omits the collaboration link when there is no room', () => {
    renderModal({ isCollaborating: true, roomId: null });

    expect(screen.queryByRole('textbox', { name: /collaboration link/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /stop collaboration/i })).toBeInTheDocument();
  });

  it('labels the footer Close rather than Cancel while collaborating', () => {
    renderModal({ isCollaborating: true, roomId: 'room-9' });

    const footer = screen.getByRole('button', { name: 'Close' });
    expect(footer).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('dismisses through the footer in the collaborating layout', () => {
    const onClose = vi.fn();
    renderModal({ isCollaborating: true, roomId: 'room-9', onClose });

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ShareModal collaborate action', () => {
  it('invokes the collaborate callback', async () => {
    const onCollaborate = vi.fn();
    renderModal({ onCollaborate });

    fireEvent.click(screen.getByRole('button', { name: /^collaborate$/i }));

    await waitFor(() => expect(onCollaborate).toHaveBeenCalledTimes(1));
  });

  it('awaits an async collaborate callback without losing the click', async () => {
    let resolve: () => void = () => {};
    const onCollaborate = vi.fn(
      () =>
        new Promise<void>(r => {
          resolve = r;
        })
    );
    renderModal({ onCollaborate });

    fireEvent.click(screen.getByRole('button', { name: /^collaborate$/i }));
    await waitFor(() => expect(onCollaborate).toHaveBeenCalledTimes(1));
    resolve();

    expect(screen.getByRole('button', { name: /^collaborate$/i })).toBeEnabled();
  });

  it('creates a local snapshot without calling the file share API', async () => {
    const createSnapshotLink = vi.fn().mockResolvedValue('https://dripl.test/canvas?snapshot=local');
    const fileShare = mockShare();
    renderModal({ fileId: '', createSnapshotLink });

    fireEvent.click(screen.getByRole('button', { name: 'Create snapshot link' }));

    expect(await screen.findByRole('textbox', { name: /shareable link/i })).toHaveValue(
      'https://dripl.test/canvas?snapshot=local'
    );
    expect(createSnapshotLink).toHaveBeenCalledTimes(1);
    expect(fileShare).not.toHaveBeenCalled();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('shares without a caller-supplied callback', async () => {
    mockShare();
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /shareable link/i })).toBeInTheDocument()
    );
  });

  it('does not close the modal or request a link', () => {
    const shareFile = mockShare();
    const onClose = vi.fn();
    renderModal({ onCollaborate: vi.fn(), onClose });

    fireEvent.click(screen.getByRole('button', { name: /^collaborate$/i }));

    expect(onClose).not.toHaveBeenCalled();
    expect(shareFile).not.toHaveBeenCalled();
  });
});

describe('ShareModal busy state', () => {
  it('disables every action button while a share request is in flight', () => {
    stallShare();
    renderModal({ onCollaborate: vi.fn(), onStopCollaboration: vi.fn() });

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));

    expect(screen.getByRole('button', { name: /creating link/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^collaborate$/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /view only/i })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /can edit/i })).toBeDisabled();
  });

  it('leaves the header close button usable while busy', () => {
    stallShare();
    const onClose = vi.fn();
    renderModal({ onClose });

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));

    const headerClose = screen.getByRole('button', { name: /close share dialog/i });
    expect(headerClose).toBeEnabled();
    fireEvent.click(headerClose);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('relabels the share button while busy and after a link exists', async () => {
    mockShare();
    renderModal();

    expect(screen.getByRole('button', { name: /^share$/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /regenerate link/i })).toBeInTheDocument()
    );
  });

  it('shows the pending label between the click and the response', () => {
    let release: (value: {
      token: string;
      permission: 'view';
      expiresAt: null;
      shareUrl: string;
    }) => void = () => {};
    vi.spyOn(apiClient, 'shareFile').mockReturnValue(
      new Promise(resolve => {
        release = resolve;
      })
    );
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    expect(screen.getByRole('button', { name: /creating link/i })).toBeInTheDocument();

    release({ token: 'tok-abc', permission: 'view', expiresAt: null, shareUrl: SHARE_URL });
  });
});

describe('ShareModal copy link', () => {
  it('offers no copy button before a link exists', () => {
    renderModal();

    expect(screen.queryByRole('button', { name: /copy share link/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^share$/i })).toBeInTheDocument();
  });

  it('copies the generated URL verbatim to the clipboard', async () => {
    const writeText = stubClipboard();
    await generateLink();

    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toBe(SHARE_URL);
  });

  it('confirms the copy in the visible button label', async () => {
    stubClipboard();
    await generateLink();

    const copyBtn = screen.getByRole('button', { name: /copy share link/i });
    expect(copyBtn).toHaveTextContent('Copy');

    fireEvent.click(copyBtn);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /copy share link/i })).toHaveTextContent('Copied')
    );
    expect(screen.getByRole('button', { name: /copy share link/i })).toBe(copyBtn);
  });

  it('reports a clipboard failure and does not claim success', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() =>
      Promise.reject(new Error('denied'))
    );
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await generateLink();

    fireEvent.click(screen.getByRole('button', { name: /copy share link/i }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Could not copy to clipboard.')
    );
    expect(screen.queryByRole('button', { name: /^copied$/i })).not.toBeInTheDocument();
  });

  it('selects the whole link when the input is clicked', async () => {
    await generateLink();

    const input = screen.getByRole('textbox', { name: /shareable link/i }) as HTMLInputElement;
    const select = vi.spyOn(input, 'select');

    fireEvent.click(input);

    expect(select).toHaveBeenCalledTimes(1);
  });
});

describe('ShareModal link label and permission state', () => {
  it('keeps the actual link permission when the next permission selection changes', async () => {
    await generateLink();

    expect(screen.getByText('View-only link')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /can edit/i }));

    expect(screen.queryByText('Editable link')).not.toBeInTheDocument();
    expect(screen.getByText('View-only link')).toBeInTheDocument();
  });
});

describe('ShareModal error channels', () => {
  it('shows the prop error and suppresses the hook error', async () => {
    vi.spyOn(apiClient, 'shareFile').mockRejectedValue(new Error('boom'));
    renderModal({ errorMessage: 'Owner revoked the link' });

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(screen.queryByText('boom')).not.toBeInTheDocument());
    expect(screen.getAllByText('Owner revoked the link')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Owner revoked the link');
  });

  it('renders the hook error with the alert role on its own', async () => {
    vi.spyOn(apiClient, 'shareFile').mockRejectedValue(new Error('share service down'));
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('share service down'));
  });

  it('clears a previous failure when the next share succeeds', async () => {
    const shareFile = vi
      .spyOn(apiClient, 'shareFile')
      .mockRejectedValueOnce(new Error('first attempt failed'))
      .mockResolvedValueOnce({
        token: 'tok-abc',
        permission: 'view',
        expiresAt: null,
        shareUrl: SHARE_URL,
      });
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(shareFile).toHaveBeenCalledTimes(2);
  });

  it('renders the feedback message alongside a healthy modal', () => {
    renderModal({ feedbackMessage: 'Link copied!' });

    expect(screen.getByText('Link copied!')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ShareModal dismissal surfaces', () => {
  it('closes on a backdrop click but not on a click inside the panel', () => {
    const onClose = vi.fn();
    const { container } = renderModal({ onClose });

    const backdrop = screen.getByRole('dialog');
    expect(backdrop).toBeInTheDocument();

    const inner = backdrop.firstElementChild as HTMLElement;
    fireEvent.click(inner);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
    void container;
  });

  it('exposes an accessible, modal dialog labelled by its heading', () => {
    renderModal();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName('Share');
    expect(screen.getByRole('heading', { name: 'Share' })).toHaveAttribute(
      'id',
      'share-modal-title'
    );
  });

  it('restyles the header close button on hover and restores it on leave', () => {
    renderModal();

    const close = screen.getByRole('button', { name: /close share dialog/i });
    expect(close.style.color).toBe('var(--color-panel-text)');
    expect(close.style.backgroundColor).toBe('');

    fireEvent.mouseEnter(close);
    expect(close.style.color).toBe('var(--color-panel-text)');
    expect(close.style.backgroundColor).toBe('rgb(232, 229, 222)');

    fireEvent.mouseLeave(close);
    expect(close.style.color).toBe('var(--color-panel-text)');
    expect(close.style.backgroundColor).toBe('transparent');
  });

  it('portals into the document body', () => {
    const { container } = renderModal();

    expect(container).toBeEmptyDOMElement();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('renders the open modal and nothing at all once it is closed', async () => {
    const { rerender, props } = renderModal();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    rerender(<ShareModal {...props} isOpen={false} />);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument(), {
      timeout: 2000,
    });
  });
});
