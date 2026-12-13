import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';

const verifyEmail = vi.hoisted(() => vi.fn<(token: string) => Promise<void>>());

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ verifyEmail }) }));

import VerifyEmailPage from '@/app/verify-email/page';

const TOKEN = 'verify-token-abc';

function pendingVerify(): { release: () => void } {
  const handle = { release: () => {} };
  verifyEmail.mockReturnValueOnce(
    new Promise<void>(resolve => {
      handle.release = () => resolve();
    })
  );
  return handle;
}

function visit(search = '') {
  window.history.replaceState({}, '', `/verify-email${search}`);
}

async function settle(): Promise<void> {
  await act(async () => {});
}

async function rerenderLater(rerender: (ui: React.ReactElement) => void): Promise<void> {
  await act(async () => {
    rerender(<VerifyEmailPage />);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyEmail.mockResolvedValue(undefined);
  visit(`?token=${encodeURIComponent(TOKEN)}`);
});

describe('/verify-email — a link with no token', () => {
  it('never calls the verification API without a token', async () => {
    visit('');
    render(<VerifyEmailPage />);

    await settle();

    expect(verifyEmail).not.toHaveBeenCalled();
  });

  it('says the token is invalid instead of spinning forever', async () => {
    visit('');
    render(<VerifyEmailPage />);

    expect(screen.getByRole('heading', { name: 'Verification failed' })).toBeInTheDocument();
    expect(screen.queryByText(/Please wait while we verify/i)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Invalid verification token')).toBeInTheDocument();
    });
    expect(document.querySelector('.animate-spin')).toBeNull();
  });

  it('offers a fresh sign-up rather than a sign-in', async () => {
    visit('');
    render(<VerifyEmailPage />);

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /sign up again/i })).toHaveAttribute(
        'href',
        '/signup'
      );
    });
    expect(screen.queryByRole('link', { name: /go to login/i })).not.toBeInTheDocument();
  });

  it('verifies when the URL does carry a token', async () => {
    render(<VerifyEmailPage />);

    await settle();

    expect(verifyEmail).toHaveBeenCalledWith(TOKEN);
  });
});

describe('/verify-email — while the verification runs', () => {
  it('shows a spinner and a waiting subtitle until the API answers', async () => {
    const { release } = pendingVerify();
    render(<VerifyEmailPage />);
    await settle();

    expect(screen.getByRole('heading', { name: 'Verifying...' })).toBeInTheDocument();
    expect(screen.getByText('Please wait while we verify your email.')).toBeInTheDocument();
    expect(document.querySelector('.animate-spin')).not.toBeNull();
    expect(
      within(screen.getByRole('region', { name: 'Verifying...' })).queryByRole('link')
    ).not.toBeInTheDocument();

    await act(async () => release());
  });

  it('takes the spinner down once the API answers', async () => {
    const { release } = pendingVerify();
    render(<VerifyEmailPage />);
    await settle();
    expect(document.querySelector('.animate-spin')).not.toBeNull();

    await act(async () => release());

    await waitFor(() => {
      expect(document.querySelector('.animate-spin')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Email verified!' })).toBeInTheDocument();
  });

  it('shows the success heading and sign-in link together', async () => {
    const { release } = pendingVerify();
    render(<VerifyEmailPage />);
    await settle();

    await act(async () => release());

    const confirmation = within(screen.getByRole('region', { name: 'Email verified!' }));
    expect(confirmation.getByRole('link', { name: 'Go to login' })).toBeInTheDocument();
    expect(document.querySelector('.animate-spin')).toBeNull();
  });
});

describe('/verify-email — a verified address', () => {
  it('sends the decoded token from the URL to the verification API', async () => {
    visit(`?token=${encodeURIComponent('a+b/c=d&e')}`);
    render(<VerifyEmailPage />);

    await settle();

    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(verifyEmail).toHaveBeenCalledWith('a+b/c=d&e');
  });

  it('confirms the verification and links to sign in', async () => {
    render(<VerifyEmailPage />);

    await waitFor(() => {
      expect(
        screen.getByText('Email verified successfully! You can now log in.')
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: /go to login/i })).toHaveAttribute('href', '/login');
  });

  it('clears the waiting subtitle once it is done', async () => {
    render(<VerifyEmailPage />);

    await settle();

    expect(screen.queryByText(/Please wait while we verify/i)).not.toBeInTheDocument();
  });

  it('verifies once and does not re-verify on a later render', async () => {
    const { rerender } = render(<VerifyEmailPage />);
    await settle();
    expect(verifyEmail).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText(/Email verified successfully/i)).toBeInTheDocument();
    });

    await rerenderLater(rerender);

    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Email verified successfully/i)).toBeInTheDocument();
  });
});

describe('/verify-email — a refused verification', () => {
  it('shows the message the server refused with', async () => {
    verifyEmail.mockRejectedValue(new Error('Verification token has expired'));
    render(<VerifyEmailPage />);

    await settle();

    expect(screen.getByRole('heading', { name: 'Verification failed' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Verification token has expired')).toBeInTheDocument();
    });
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    verifyEmail.mockRejectedValue('kaboom');
    render(<VerifyEmailPage />);

    await settle();

    await waitFor(() => {
      expect(screen.getByText('Failed to verify email')).toBeInTheDocument();
    });
  });

  it('offers a fresh sign-up, not a sign-in, when the verification fails', async () => {
    verifyEmail.mockRejectedValue(new Error('Verification token has expired'));
    render(<VerifyEmailPage />);

    await settle();

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /sign up again/i })).toHaveAttribute(
        'href',
        '/signup'
      );
    });
    expect(screen.queryByRole('link', { name: /go to login/i })).not.toBeInTheDocument();
  });

  it('keeps the success sign-in link away from a failure', async () => {
    verifyEmail.mockRejectedValue(new Error('Verification token has expired'));
    render(<VerifyEmailPage />);

    await settle();
    await waitFor(() => {
      expect(screen.getByText('Verification token has expired')).toBeInTheDocument();
    });

    expect(screen.queryByRole('link', { name: /go to login/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Email verified successfully/i)).not.toBeInTheDocument();
    verifyEmail.mockResolvedValueOnce(undefined);
    render(<VerifyEmailPage />);
    await waitFor(() => {
      expect(screen.getByRole('link', { name: /go to login/i })).toHaveAttribute('href', '/login');
    });
  });

  it('does not re-verify after a failure on a later render', async () => {
    verifyEmail.mockRejectedValue(new Error('Verification token has expired'));
    const { rerender } = render(<VerifyEmailPage />);
    await settle();
    expect(verifyEmail).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText('Verification token has expired')).toBeInTheDocument();
    });

    await rerenderLater(rerender);

    expect(verifyEmail).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Verification token has expired')).toBeInTheDocument();
  });
});
