import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
const login = vi.hoisted(() => vi.fn<(email: string, password: string) => Promise<void>>());

vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ login }) }));

import LoginPage from '@/app/login/page';

const EMAIL = 'ada@dripl.test';

function visit(search = '') {
  window.history.replaceState({}, '', `/login${search}`);
}

function emailField() {
  return screen.getByPlaceholderText('Enter your email');
}

function passwordField() {
  return screen.getByPlaceholderText('Password');
}

function submitButton() {
  return screen.getByRole('button', { name: /sign in with email|signing in/i });
}

function signInButton() {
  return screen.getByRole('button', { name: /^sign in with email$/i });
}

function googleLink() {
  return screen.getByRole('link', { name: /continue with google/i });
}

function fillCredentials() {
  fireEvent.change(emailField(), { target: { value: EMAIL } });
  fireEvent.change(passwordField(), { target: { value: 'hunter2' } });
}

async function submitForm() {
  fireEvent.click(signInButton());
  await act(async () => {});
}

async function settle(): Promise<void> {
  await act(async () => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  login.mockResolvedValue(undefined);
  visit();
});

describe('/login — successful sign-in', () => {
  it('submits exactly what was typed and then leaves for the dashboard', async () => {
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(login).toHaveBeenCalledTimes(1);
    expect(login).toHaveBeenCalledWith(EMAIL, 'hunter2');
    expect(router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('returns the user to the internal path a protected route asked for', async () => {
    visit('?next=%2Ffile%2Fabc');
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(router.replace).toHaveBeenCalledWith('/file/abc');
  });

  it('refuses a protocol-relative next path', async () => {
    visit('?next=%2F%2Fevil.test%2Fsteal');
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('refuses an absolute next path', async () => {
    visit('?next=https%3A%2F%2Fevil.test');
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('carries the same validated next path into the Google sign-in link', () => {
    visit('?next=%2Ffile%2Fabc');
    render(<LoginPage />);

    expect(googleLink()).toHaveAttribute('href', '/api/auth/google?next=%2Ffile%2Fabc');
  });

  it('replaces history rather than pushing the signed-in session', async () => {
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledTimes(1);
  });
});

describe('/login — a refused sign-in', () => {
  it('shows the server message and does not move', async () => {
    login.mockRejectedValue(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('releases the in-flight latch so a second attempt is possible', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();

    await submitForm();
    expect(signInButton()).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid email or password');

    await submitForm();

    expect(login).toHaveBeenCalledTimes(2);
    expect(router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('disables the submit control and swaps its label while the request is in flight', async () => {
    let release: () => void = () => {};
    login.mockReturnValue(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    render(<LoginPage />);
    fillCredentials();

    fireEvent.click(signInButton());
    await settle();

    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveTextContent(/signing in/i);

    await act(async () => release());
    expect(signInButton()).toBeEnabled();
    expect(signInButton()).toHaveTextContent(/sign in with email/i);
  });

  it('does not fire a second request for a click made while the first is in flight', async () => {
    let release: () => void = () => {};
    login.mockReturnValue(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    render(<LoginPage />);
    fillCredentials();

    fireEvent.click(signInButton());
    await settle();
    fireEvent.click(submitButton());
    await settle();

    expect(login).toHaveBeenCalledTimes(1);

    await act(async () => release());
  });

  it('fires one request for two submits in the same tick', async () => {
    render(<LoginPage />);
    fillCredentials();

    act(() => {
      fireEvent.click(signInButton());
      fireEvent.click(signInButton());
    });
    await settle();

    expect(login).toHaveBeenCalledTimes(1);
  });

  it('takes the previous failure down while the next attempt is in flight', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();
    await submitForm();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    let release: () => void = () => {};
    login.mockReturnValueOnce(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    fireEvent.click(signInButton());
    await settle();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    await act(async () => release());
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    login.mockRejectedValue('kaboom');
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to login');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('cancels the browser default so the form never navigates', () => {
    render(<LoginPage />);
    fillCredentials();
    const form = emailField().closest('form');
    if (!form) throw new Error('login form not rendered');

    expect(fireEvent.submit(form)).toBe(false);
  });

  it('keeps the typed credentials on screen after a refusal', async () => {
    login.mockRejectedValue(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(emailField()).toHaveValue(EMAIL);
    expect(passwordField()).toHaveValue('hunter2');
  });

  it('keeps the password masked', () => {
    render(<LoginPage />);
    fillCredentials();

    expect(passwordField()).toHaveAttribute('type', 'password');
    expect(emailField()).toHaveAttribute('type', 'email');
  });

  it('makes no API call at all for an empty submit', async () => {
    render(<LoginPage />);

    expect(emailField()).toBeRequired();
    expect(passwordField()).toBeRequired();
    await submitForm();

    expect(login).not.toHaveBeenCalled();
  });

  it('does submit once the required fields are filled', async () => {
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(login).toHaveBeenCalledTimes(1);
  });
});

describe('/login — retry from the error banner', () => {
  it('clears the stale message before the retry request goes out', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();
    await submitForm();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    let release: () => void = () => {};
    login.mockReturnValueOnce(
      new Promise<void>(resolve => {
        release = resolve;
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    await settle();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    await act(async () => release());
    expect(router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('re-submits the credentials rather than only hiding the message', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();
    await submitForm();

    login.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    await settle();

    expect(login).toHaveBeenCalledTimes(2);
    expect(login).toHaveBeenLastCalledWith(EMAIL, 'hunter2');
  });
});

describe('/login — messages from the auth callback', () => {
  it.each([
    ['auth_failed', /failed while creating your session/i],
    ['oauth_not_configured', /not configured on this server/i],
    ['token_exchange_failed', /failed during token exchange/i],
    ['invalid_state', /sign-in session expired/i],
    ['missing_code', /did not return an authorization code/i],
  ])('surfaces the %s callback code as readable text', (code, expected) => {
    visit(`?error=${code}`);
    render(<LoginPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(expected);
  });

  it('names Google as the source for any unrecognised google_* code', () => {
    visit('?error=google_something_new_from_the_provider');
    render(<LoginPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(/google declined the sign-in request/i);
  });

  it('falls back to a generic message for an unknown code', () => {
    visit('?error=something_brand_new');
    render(<LoginPage />);

    expect(screen.getByRole('alert')).toHaveTextContent(/sign-in failed\. please try again/i);
  });

  it('flags the shell as in-error state so the whole form reacts', () => {
    visit('?error=auth_failed');
    const { container } = render(<LoginPage />);

    expect(container.querySelector('.t-input.is-error')).not.toBeNull();
  });

  it('shows a generic failure with no resend link for an unverified-shaped refusal', async () => {
    login.mockRejectedValue(new Error('Invalid email or password'));
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Invalid email or password');
    expect(alert).not.toHaveTextContent('An error occurred');
    expect(screen.queryByRole('link', { name: /resend verification/i })).not.toBeInTheDocument();

    expect(router.replace).not.toHaveBeenCalled();
  });

  it('still shows an ordinary failure as plain text', async () => {
    login.mockRejectedValue(new Error('Invalid credentials'));
    render(<LoginPage />);
    fillCredentials();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(screen.queryByRole('link', { name: /resend verification/i })).not.toBeInTheDocument();
  });
});

describe('/login — the Google path', () => {
  it('is a link to the server-side redirect and does not call the password API', async () => {
    render(<LoginPage />);

    expect(googleLink()).toHaveAttribute('href', '/api/auth/google?next=%2Fdashboard');
    expect(signInButton()).toHaveAttribute('type', 'submit');

    fireEvent.click(googleLink());
    await settle();

    expect(login).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
