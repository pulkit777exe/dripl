import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const resendVerification = vi.hoisted(() => vi.fn<(email: string) => Promise<void>>());

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ resendVerification }) }));

import VerifyPendingPage from '@/app/verify-pending/page';

const EMAIL = 'ada@dripl.test';

function visit(search = '') {
  window.history.replaceState({}, '', `/verify-pending${search}`);
}

function resendButton(): HTMLElement {
  return screen.getByRole('button', { name: /resend verification email|sending/i });
}

function pendingResend(): { release: () => void } {
  const handle = { release: () => {} };
  resendVerification.mockReturnValueOnce(
    new Promise<void>(resolve => {
      handle.release = () => resolve();
    })
  );
  return handle;
}

async function settle(): Promise<void> {
  await act(async () => {});
}

async function clickResend() {
  fireEvent.click(resendButton());
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  resendVerification.mockResolvedValue(undefined);
  visit(`?email=${encodeURIComponent(EMAIL)}`);
});

describe('/verify-pending — the address it was sent to', () => {
  it('shows the address the verification email went to', () => {
    render(<VerifyPendingPage />);

    expect(screen.getByText(/Sent to:/i)).toBeInTheDocument();
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
  });

  it('decodes a percent-encoded address before showing it', () => {
    visit(`?email=${encodeURIComponent('a+b@x.test')}`);

    render(<VerifyPendingPage />);

    expect(screen.getByText('a+b@x.test')).toBeInTheDocument();
  });

  it('omits the address line entirely when the URL carries none', () => {
    visit('');

    render(<VerifyPendingPage />);

    expect(screen.queryByText(/Sent to:/i)).not.toBeInTheDocument();
  });

  it('sends the decoded address from the URL to the resend API', async () => {
    visit(`?email=${encodeURIComponent('a+b@x.test')}`);
    render(<VerifyPendingPage />);

    await clickResend();

    expect(resendVerification).toHaveBeenCalledTimes(1);
    expect(resendVerification).toHaveBeenCalledWith('a+b@x.test');
  });

  it('will not send anything when the URL carries no address', async () => {
    visit('');
    render(<VerifyPendingPage />);

    expect(resendButton()).toBeDisabled();
    await clickResend();

    expect(resendVerification).not.toHaveBeenCalled();
  });

  it('enables the button as soon as the URL carries an address', () => {
    render(<VerifyPendingPage />);

    expect(resendButton()).toBeEnabled();
  });
});

describe('/verify-pending — an email that was sent', () => {
  it('confirms the send', async () => {
    render(<VerifyPendingPage />);

    await clickResend();

    expect(
      screen.getByText('Verification email sent! Please check your inbox.')
    ).toBeInTheDocument();
  });

  it('takes the previous refusal down while the next send is in flight', async () => {
    resendVerification.mockRejectedValueOnce(new Error('Too many requests'));
    render(<VerifyPendingPage />);
    await clickResend();
    expect(screen.getByText('Too many requests')).toBeInTheDocument();

    const { release } = pendingResend();
    fireEvent.click(resendButton());
    await settle();

    expect(screen.queryByText('Too many requests')).not.toBeInTheDocument();
    expect(resendButton()).toBeDisabled();
    expect(screen.getByText(/Sending/i)).toBeInTheDocument();

    await act(async () => release());
    expect(screen.getByText(/Verification email sent/i)).toBeInTheDocument();
  });

  it('takes the previous confirmation down before a second attempt', async () => {
    render(<VerifyPendingPage />);
    await clickResend();
    expect(screen.getByText(/Verification email sent/i)).toBeInTheDocument();

    const { release } = pendingResend();
    fireEvent.click(resendButton());
    await settle();

    expect(screen.queryByText(/Verification email sent/i)).not.toBeInTheDocument();

    await act(async () => release());
  });

  it('still shows the address alongside the confirmation', async () => {
    render(<VerifyPendingPage />);

    await clickResend();

    expect(screen.getByText(/Verification email sent/i)).toBeInTheDocument();
    expect(screen.getByText(EMAIL)).toBeInTheDocument();
  });
});

describe('/verify-pending — a refused resend', () => {
  it('shows the message the server refused with', async () => {
    resendVerification.mockRejectedValue(new Error('Too many requests'));
    render(<VerifyPendingPage />);

    await clickResend();

    expect(screen.getByText('Too many requests')).toBeInTheDocument();
    expect(screen.queryByText(/Verification email sent/i)).not.toBeInTheDocument();
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    resendVerification.mockRejectedValue('kaboom');
    render(<VerifyPendingPage />);

    await clickResend();

    expect(screen.getByText('Failed to resend email')).toBeInTheDocument();
  });

  it('releases the in-flight latch so a second attempt is possible', async () => {
    resendVerification.mockRejectedValueOnce(new Error('Too many requests'));
    render(<VerifyPendingPage />);
    await clickResend();
    expect(resendButton()).toBeEnabled();
    expect(screen.getByText('Too many requests')).toBeInTheDocument();

    await clickResend();

    expect(resendVerification).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Verification email sent/i)).toBeInTheDocument();
  });

  it('disables the control and swaps its label while the send is in flight', async () => {
    const { release } = pendingResend();
    render(<VerifyPendingPage />);

    fireEvent.click(resendButton());
    await settle();

    expect(resendButton()).toBeDisabled();
    expect(resendButton()).toHaveTextContent(/sending/i);

    await act(async () => release());

    expect(resendButton()).toBeEnabled();
    expect(resendButton()).toHaveTextContent(/resend verification email/i);
  });

  it('does not fire a second request for a click made while the first is in flight', async () => {
    const { release } = pendingResend();
    render(<VerifyPendingPage />);

    fireEvent.click(resendButton());
    await settle();
    fireEvent.click(resendButton());
    await settle();

    expect(resendVerification).toHaveBeenCalledTimes(1);

    await act(async () => release());
  });

  it('fires one request per same-tick double click', async () => {
    render(<VerifyPendingPage />);

    act(() => {
      fireEvent.click(resendButton());
      fireEvent.click(resendButton());
    });
    await settle();

    expect(resendVerification).toHaveBeenCalledTimes(2);
  });

  it('keeps the address on screen after a refusal', async () => {
    resendVerification.mockRejectedValue(new Error('Too many requests'));
    render(<VerifyPendingPage />);

    await clickResend();

    expect(screen.getByText(EMAIL)).toBeInTheDocument();
  });
});

describe('/verify-pending — the way out', () => {
  it('offers a route to sign in for someone who already verified', () => {
    render(<VerifyPendingPage />);

    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/login');
  });

  it('sends nothing when the sign-in link is followed', async () => {
    render(<VerifyPendingPage />);

    fireEvent.click(screen.getByRole('link', { name: /sign in/i }));
    await settle();

    expect(resendVerification).not.toHaveBeenCalled();
  });
});
