import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const forgotPassword = vi.hoisted(() => vi.fn<(email: string) => Promise<void>>());

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ forgotPassword }) }));

import ForgotPasswordPage from '@/app/forgot-password/page';

const EMAIL = 'Ada.Lovelace@Dripl.Test';

function emailField(): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>('input[type="email"]');
  if (field === null) throw new Error('the reset-request form did not render an email input');
  return field;
}

function submitButton(): HTMLElement {
  return screen.getByRole('button', { name: /send reset link|sending link/i });
}

function form(): HTMLFormElement {
  const found = emailField().closest('form');
  if (found === null) throw new Error('the reset-request form did not render a <form>');
  return found;
}

function typeEmail(value = EMAIL) {
  fireEvent.change(emailField(), { target: { value } });
}

async function settle(): Promise<void> {
  await act(async () => {});
}

async function submit() {
  fireEvent.click(submitButton());
  await settle();
}

function pendingRequest(): { release: () => void } {
  const handle = { release: () => {} };
  forgotPassword.mockReturnValueOnce(
    new Promise<void>(resolve => {
      handle.release = () => resolve();
    })
  );
  return handle;
}

function shellInput(): HTMLElement {
  const shell = document.querySelector<HTMLElement>('.t-input');
  if (shell === null) throw new Error('the auth shell did not render');
  return shell;
}

beforeEach(() => {
  vi.clearAllMocks();
  forgotPassword.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('/forgot-password — the request form', () => {
  it('will not send a request without an address', async () => {
    render(<ForgotPasswordPage />);

    expect(submitButton()).toBeDisabled();
    await submit();

    expect(forgotPassword).not.toHaveBeenCalled();
  });

  it('sends as soon as an address is typed', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    expect(submitButton()).toBeEnabled();
    await submit();

    expect(forgotPassword).toHaveBeenCalledWith(EMAIL);
  });

  it('sends exactly the typed address it shows', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();
    const shown = emailField().value;

    await submit();

    expect(forgotPassword).toHaveBeenCalledTimes(1);
    expect(shown).toBe(EMAIL);
    expect(forgotPassword).toHaveBeenCalledWith(shown);
  });

  it('marks the address field required', () => {
    render(<ForgotPasswordPage />);

    expect(emailField()).toBeRequired();
  });

  it('reaches the API with an empty address when the form is submitted directly', async () => {
    render(<ForgotPasswordPage />);

    fireEvent.submit(form());
    await settle();

    expect(forgotPassword).toHaveBeenCalledWith('');
  });

  it('submits through the form itself once an address is typed', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    fireEvent.submit(form());
    await settle();

    expect(forgotPassword).toHaveBeenCalledWith(EMAIL);
  });

  it('cancels the browser default so the form never navigates', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    expect(fireEvent.submit(form())).toBe(false);
    await settle();
  });

  it('asks for an email address, not free text', () => {
    render(<ForgotPasswordPage />);

    expect(emailField()).toHaveAttribute('type', 'email');
  });

  it('offers a way back to sign in', () => {
    render(<ForgotPasswordPage />);

    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/login');
  });

  it('renders no error banner before anything has failed', () => {
    render(<ForgotPasswordPage />);

    expect(document.querySelector('.t-error-msg')).toBeNull();
  });

  it('renders the same banner element once a request is refused', async () => {
    forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
    render(<ForgotPasswordPage />);
    typeEmail();
    expect(document.querySelector('.t-error-msg')).toBeNull();

    await submit();

    expect(document.querySelector('.t-error-msg')).not.toBeNull();
    expect(document.querySelector('.t-error-msg')?.textContent).toBe(
      'No account found for that email.'
    );
  });

  it('renders no error banner while the request is in flight', async () => {
    const { release } = pendingRequest();
    render(<ForgotPasswordPage />);
    typeEmail();

    fireEvent.click(submitButton());
    await settle();

    expect(submitButton()).toBeDisabled();
    expect(document.querySelector('.t-error-msg')).toBeNull();

    await act(async () => release());
  });
});

describe('/forgot-password — the request in flight', () => {
  it('disables the control and swaps its label while the request is in flight', async () => {
    const { release } = pendingRequest();
    render(<ForgotPasswordPage />);
    typeEmail();

    fireEvent.click(submitButton());
    await settle();

    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveTextContent(/sending link/i);
    expect(emailField()).toBeInTheDocument();

    await act(async () => release());

    expect(screen.getByText(/Reset link sent/i)).toBeInTheDocument();
  });

  it('does not fire a second request for a click made while the first is in flight', async () => {
    const { release } = pendingRequest();
    render(<ForgotPasswordPage />);
    typeEmail();

    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(submitButton());
    await settle();

    expect(forgotPassword).toHaveBeenCalledTimes(1);

    await act(async () => release());
  });

  it('fires one request per same-tick double submit', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    act(() => {
      fireEvent.click(submitButton());
      fireEvent.click(submitButton());
    });
    await settle();

    expect(forgotPassword).toHaveBeenCalledTimes(2);
  });
});

describe('/forgot-password — a link that was sent', () => {
  it('replaces the form with a confirmation and takes the field away', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(
      screen.getByText('Reset link sent. Check your inbox and spam folder.')
    ).toBeInTheDocument();
    expect(document.querySelector('input[type="email"]')).toBeNull();
    expect(document.querySelector('form')).toBeNull();
  });

  it('tells the user to check the spam folder as well', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(screen.getByText(/spam folder/i)).toBeInTheDocument();
  });

  it('offers one route onwards, to sign in', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    const links = within(screen.getByRole('region', { name: 'Reset password' })).getAllByRole(
      'link'
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: /back to login/i })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows no error banner after a success', async () => {
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(document.querySelector('.t-error-msg')).toBeNull();
    expect(screen.queryByText(/failed to submit request/i)).not.toBeInTheDocument();
  });
});

describe('/forgot-password — a refused request', () => {
  it.each([
    ['rate limited', 'Too many requests. Try again later.'],
    ['an unknown address', 'No account found for that email.'],
    ['an API failure', 'Internal server error'],
  ])('shows the message the server refused with when it is %s', async (_label, message) => {
    forgotPassword.mockRejectedValue(new Error(message));
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    const banner = screen.getByText(message);
    expect(banner).toBeInTheDocument();
    expect(banner.closest('.t-error-msg')).not.toBeNull();
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    forgotPassword.mockRejectedValue('kaboom');
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(screen.getByText('Failed to submit request.')).toBeInTheDocument();
  });

  it('leaves the control usable so the refusal can be acted on', async () => {
    forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();
    expect(submitButton()).toBeEnabled();

    typeEmail('ada+retry@dripl.test');
    await submit();

    expect(forgotPassword).toHaveBeenCalledTimes(2);
    expect(forgotPassword).toHaveBeenLastCalledWith('ada+retry@dripl.test');
  });

  it('keeps the form rather than claiming the link was sent', async () => {
    forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(screen.queryByText(/Reset link sent/i)).not.toBeInTheDocument();
    expect(emailField()).toBeInTheDocument();
  });

  it('keeps the typed address on screen after a refusal', async () => {
    forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
    render(<ForgotPasswordPage />);
    typeEmail();

    await submit();

    expect(emailField()).toHaveValue(EMAIL);
  });

  it('returns the shell out of its error style once the shake is over', async () => {
    vi.useFakeTimers();
    try {
      forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
      render(<ForgotPasswordPage />);
      typeEmail();

      fireEvent.click(submitButton());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(shellInput()).toHaveClass('is-error');
      expect(screen.getByText('No account found for that email.')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });

      expect(shellInput()).not.toHaveClass('is-error');
      expect(screen.getByText('No account found for that email.')).toBeInTheDocument();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('applies the error style only while the shake is running', async () => {
    vi.useFakeTimers();
    try {
      forgotPassword.mockRejectedValue(new Error('No account found for that email.'));
      render(<ForgotPasswordPage />);
      typeEmail();

      expect(shellInput()).not.toHaveClass('is-error');

      fireEvent.click(submitButton());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(shellInput()).toHaveClass('is-error');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(shellInput()).toHaveClass('is-error');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('starts in the shell’s normal style', () => {
    render(<ForgotPasswordPage />);

    expect(shellInput()).not.toHaveClass('is-error');
    expect(shellInput()).toHaveClass('t-input');
  });
});
