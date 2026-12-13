import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const resetPassword = vi.hoisted(() => vi.fn<(token: string, password: string) => Promise<void>>());

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ resetPassword }) }));

import ResetPasswordPage from '@/app/reset-password/page';

const TOKEN = 'reset-token-abc';
const PASSWORD = 'correct-horse-battery-staple';

function visit(search = '') {
  window.history.replaceState({}, '', `/reset-password${search}`);
}

function passwordField(): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>('input[type="password"]');
  if (field === null) throw new Error('the reset form did not render a password input');
  return field;
}

function submitButton(): HTMLElement {
  return screen.getByRole('button', { name: /reset password|resetting/i });
}

function resetButton(): HTMLElement {
  return submitButton();
}

function form(): HTMLFormElement {
  const found = passwordField().closest('form');
  if (found === null) throw new Error('the reset form did not render a <form>');
  return found;
}

async function submitForm() {
  fireEvent.click(resetButton());
  await settle();
}

async function settle(): Promise<void> {
  await act(async () => {});
}

function pendingReset(): { release: () => void } {
  const handle = { release: () => {} };
  resetPassword.mockReturnValueOnce(
    new Promise<void>(resolve => {
      handle.release = () => resolve();
    })
  );
  return handle;
}

function typePassword(value = PASSWORD) {
  fireEvent.change(passwordField(), { target: { value } });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetPassword.mockResolvedValue(undefined);
  visit(`?token=${TOKEN}`);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('/reset-password — arriving without a token', () => {
  it('refuses to render a form when the URL carries no token', () => {
    visit('');

    render(<ResetPasswordPage />);

    expect(screen.getByText('Invalid or missing reset token.')).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.queryByRole('button', { name: /reset password/i })).not.toBeInTheDocument();
  });

  it('offers a way to request a fresh link', () => {
    visit('');

    render(<ResetPasswordPage />);

    expect(screen.getByRole('link', { name: /request a new link/i })).toHaveAttribute(
      'href',
      '/forgot-password'
    );
  });

  it('makes no reset request for a refused arrival', async () => {
    visit('');
    render(<ResetPasswordPage />);

    await settle();

    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('renders the form when the URL does carry a token', () => {
    render(<ResetPasswordPage />);

    expect(screen.queryByText('Invalid or missing reset token.')).not.toBeInTheDocument();
    expect(passwordField()).toBeInTheDocument();
    expect(resetButton()).toHaveAttribute('type', 'submit');
  });
});

describe('/reset-password — a successful reset', () => {
  it('sends exactly the URL token and the typed password', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    expect(resetPassword).toHaveBeenCalledTimes(1);
    expect(resetPassword).toHaveBeenCalledWith(TOKEN, PASSWORD);
  });

  it('decodes a percent-encoded token before sending it', async () => {
    visit(`?token=${encodeURIComponent('a+b/c=d&e')}`);

    render(<ResetPasswordPage />);
    typePassword();
    await submitForm();

    expect(resetPassword).toHaveBeenCalledWith('a+b/c=d&e', PASSWORD);
  });

  it('replaces the form with a confirmation and takes the password field away', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    expect(screen.getByText(/Password reset successful/i)).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();
  });

  it('redirects to /login exactly 2.5 seconds after the success', async () => {
    vi.useFakeTimers();
    try {
      render(<ResetPasswordPage />);
      typePassword();
      await submitForm();

      expect(screen.getByText(/Password reset successful/i)).toBeInTheDocument();
      expect(router.push).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2499);
      });
      expect(router.push).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(router.push).toHaveBeenCalledTimes(1);
      expect(router.push).toHaveBeenCalledWith('/login');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('still pushes to /login after the success screen has been unmounted', async () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(<ResetPasswordPage />);
      typePassword();
      await submitForm();
      expect(screen.getByText(/Password reset successful/i)).toBeInTheDocument();

      unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });

      expect(router.push).toHaveBeenCalledWith('/login');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

describe('/reset-password — a refused reset', () => {
  it('shows the message the server refused with', async () => {
    resetPassword.mockRejectedValue(new Error('Reset token is invalid or has expired'));
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    const banner = screen.getByText('Reset token is invalid or has expired');
    expect(banner).toBeInTheDocument();
    expect(banner.closest('.t-error-msg')).not.toBeNull();
  });

  it('leaves the control usable so the refusal can be acted on', async () => {
    resetPassword.mockRejectedValueOnce(new Error('Reset token is invalid or has expired'));
    render(<ResetPasswordPage />);
    typePassword();
    await submitForm();
    expect(resetButton()).toBeEnabled();
    expect(screen.getByText('Reset token is invalid or has expired')).toBeInTheDocument();

    await submitForm();

    expect(resetPassword).toHaveBeenCalledTimes(2);
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    resetPassword.mockRejectedValue('kaboom');
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    expect(screen.getByText('Failed to reset password.')).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('does not navigate on a refusal', async () => {
    resetPassword.mockRejectedValue(new Error('Reset token is invalid or has expired'));
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the typed password on screen after a refusal', async () => {
    resetPassword.mockRejectedValue(new Error('Reset token is invalid or has expired'));
    render(<ResetPasswordPage />);
    typePassword();

    await submitForm();

    expect(passwordField()).toHaveValue(PASSWORD);
    expect(passwordField()).toHaveAttribute('type', 'password');
  });
});

describe('/reset-password — the request in flight', () => {
  it('disables the control and swaps its label while the reset is in flight', async () => {
    const { release } = pendingReset();
    render(<ResetPasswordPage />);
    typePassword();

    fireEvent.click(resetButton());
    await settle();

    expect(resetButton()).toBeDisabled();
    expect(resetButton()).toHaveTextContent(/resetting/i);

    await act(async () => release());

    expect(screen.getByText(/Password reset successful/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /resetting/i })).not.toBeInTheDocument();
  });

  it('does not fire a second request for a click made while the first is in flight', async () => {
    const { release } = pendingReset();
    render(<ResetPasswordPage />);
    typePassword();

    fireEvent.click(resetButton());
    await settle();
    fireEvent.click(resetButton());
    await settle();

    expect(resetPassword).toHaveBeenCalledTimes(1);

    await act(async () => release());
  });

  it('fires one request per same-tick double submit', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    act(() => {
      fireEvent.click(resetButton());
      fireEvent.click(resetButton());
    });
    await settle();

    expect(resetPassword).toHaveBeenCalledTimes(2);
  });
});

describe('/reset-password — the form itself', () => {
  it('will not submit an empty password', async () => {
    render(<ResetPasswordPage />);

    expect(resetButton()).toBeDisabled();
    await submitForm();

    expect(resetPassword).not.toHaveBeenCalled();
  });

  it('submits as soon as a password is typed', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    expect(resetButton()).toBeEnabled();
    await submitForm();

    expect(resetPassword).toHaveBeenCalledWith(TOKEN, PASSWORD);
  });

  it('marks the password field required', () => {
    render(<ResetPasswordPage />);

    expect(passwordField()).toBeRequired();
  });

  it('reaches the API with an empty password when the form is submitted directly', async () => {
    render(<ResetPasswordPage />);

    fireEvent.submit(form());
    await settle();

    expect(resetPassword).toHaveBeenCalledWith(TOKEN, '');
  });

  it('submits through the form itself once a password is typed', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    fireEvent.submit(form());
    await settle();

    expect(resetPassword).toHaveBeenCalledWith(TOKEN, PASSWORD);
  });

  it('cancels the browser default so the form never navigates', async () => {
    render(<ResetPasswordPage />);
    typePassword();

    expect(fireEvent.submit(form())).toBe(false);
    await settle();
  });

  it('keeps the password masked', () => {
    render(<ResetPasswordPage />);
    typePassword();

    expect(passwordField()).toHaveAttribute('type', 'password');
  });
});
