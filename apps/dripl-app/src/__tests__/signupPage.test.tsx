import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const signup = vi.hoisted(() =>
  vi.fn<
    (email: string, password: string, name?: string) => Promise<{ pendingVerification?: boolean }>
  >()
);

vi.mock('next/navigation', () => ({ useRouter: () => router }));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ signup }) }));

import SignupPage from '@/app/signup/page';

const EMAIL = 'ada@dripl.test';
const NAME = 'Ada Lovelace';

function nameField() {
  return screen.getByPlaceholderText('Full name');
}

function emailField() {
  return screen.getByPlaceholderText('Enter your email');
}

function passwordField() {
  return screen.getByPlaceholderText('Password');
}

function submitButton() {
  return screen.getByRole('button', { name: /sign up with email|creating account/i });
}

function signUpButton() {
  return screen.getByRole('button', { name: /^sign up with email$/i });
}

function googleLink() {
  return screen.getByRole('link', { name: /continue with google/i });
}

function fillForm() {
  fireEvent.change(nameField(), { target: { value: NAME } });
  fireEvent.change(emailField(), { target: { value: EMAIL } });
  fireEvent.change(passwordField(), { target: { value: 'hunter2' } });
}

async function submitForm() {
  fireEvent.click(signUpButton());
  await act(async () => {});
}

async function settle(): Promise<void> {
  await act(async () => {});
}

function pendingSignup(): { release: () => void } {
  const handle = { release: () => {} };
  signup.mockReturnValueOnce(
    new Promise(resolve => {
      handle.release = () => resolve({});
    })
  );
  return handle;
}

beforeEach(() => {
  vi.clearAllMocks();
  signup.mockResolvedValue({});
});

describe('/signup — a successful sign-up', () => {
  it('submits the address, password and name, then goes to the verify-pending page', async () => {
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(signup).toHaveBeenCalledTimes(1);
    expect(signup).toHaveBeenCalledWith(EMAIL, 'hunter2', NAME);
    expect(router.push).toHaveBeenCalledWith(`/verify-pending?email=${encodeURIComponent(EMAIL)}`);
    expect(router.push).not.toHaveBeenCalledWith('/dashboard');
  });

  it('sends a pending account to the verify-pending page, not the dashboard', async () => {
    signup.mockResolvedValueOnce({ pendingVerification: true });
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(router.push).toHaveBeenCalledWith(`/verify-pending?email=${encodeURIComponent(EMAIL)}`);
    expect(router.push).not.toHaveBeenCalledWith('/dashboard');
  });

  it('encodes the address carried into the verify-pending link', async () => {
    signup.mockResolvedValueOnce({ pendingVerification: true });
    render(<SignupPage />);
    fireEvent.change(emailField(), { target: { value: 'a+b@x.test' } });
    fireEvent.change(passwordField(), { target: { value: 'hunter2' } });

    await submitForm();

    expect(router.push).toHaveBeenCalledWith('/verify-pending?email=a%2Bb%40x.test');
  });

  it('does not navigate when the signup fails', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('/signup — a refused sign-up', () => {
  it('shows the server message for a refused sign-up', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Request failed');
  });

  it('releases the in-flight latch so a second attempt is possible', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();
    await submitForm();
    expect(signUpButton()).toBeEnabled();

    await submitForm();

    expect(signup).toHaveBeenCalledTimes(2);
    expect(router.push).toHaveBeenCalledWith(`/verify-pending?email=${encodeURIComponent(EMAIL)}`);
  });

  it('disables the submit control and swaps its label while the request is in flight', async () => {
    const { release } = pendingSignup();
    render(<SignupPage />);
    fillForm();

    fireEvent.click(signUpButton());
    await settle();

    expect(submitButton()).toBeDisabled();
    expect(submitButton()).toHaveTextContent(/creating account/i);

    await act(async () => release());
    expect(signUpButton()).toBeEnabled();
    expect(signUpButton()).toHaveTextContent(/sign up with email/i);
  });

  it('does not fire a second request for a click made while the first is in flight', async () => {
    const { release } = pendingSignup();
    render(<SignupPage />);
    fillForm();

    fireEvent.click(signUpButton());
    await settle();
    fireEvent.click(submitButton());
    await settle();

    expect(signup).toHaveBeenCalledTimes(1);

    await act(async () => release());
  });

  it('fires one request for two submits in the same tick', async () => {
    render(<SignupPage />);
    fillForm();

    act(() => {
      fireEvent.click(signUpButton());
      fireEvent.click(signUpButton());
    });
    await settle();

    expect(signup).toHaveBeenCalledTimes(1);
  });

  it('takes the previous failure down while the next attempt is in flight', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();
    await submitForm();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    const { release } = pendingSignup();
    fireEvent.click(signUpButton());
    await settle();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    await act(async () => release());
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    signup.mockRejectedValueOnce('kaboom');
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to sign up');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('cancels the browser default so the form never navigates', () => {
    render(<SignupPage />);
    fillForm();
    const form = emailField().closest('form');
    if (!form) throw new Error('signup form not rendered');

    expect(fireEvent.submit(form)).toBe(false);
  });

  it('keeps the typed name, address and password on screen after a refusal', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(nameField()).toHaveValue(NAME);
    expect(emailField()).toHaveValue(EMAIL);
    expect(passwordField()).toHaveValue('hunter2');
  });

  it('makes no API call at all for an empty submit', async () => {
    render(<SignupPage />);

    expect(emailField()).toBeRequired();
    expect(passwordField()).toBeRequired();
    await submitForm();

    expect(signup).not.toHaveBeenCalled();
  });

  it('submits an empty name when the optional name field is left blank', async () => {
    render(<SignupPage />);
    expect(nameField()).not.toBeRequired();
    fireEvent.change(emailField(), { target: { value: EMAIL } });
    fireEvent.change(passwordField(), { target: { value: 'hunter2' } });

    await submitForm();

    expect(signup).toHaveBeenCalledWith(EMAIL, 'hunter2', '');
  });

  it('keeps the password masked', () => {
    render(<SignupPage />);
    fillForm();

    expect(passwordField()).toHaveAttribute('type', 'password');
    expect(emailField()).toHaveAttribute('type', 'email');
    expect(nameField()).toHaveAttribute('type', 'text');
  });
});

describe('/signup — retry from the error banner', () => {
  it('clears the stale message before the retry request goes out', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();
    await submitForm();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    const { release } = pendingSignup();
    fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    await settle();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(submitButton()).toBeDisabled();

    await act(async () => release());
    expect(router.push).toHaveBeenCalledWith(`/verify-pending?email=${encodeURIComponent(EMAIL)}`);
  });

  it('re-submits the same credentials rather than only hiding the message', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();
    await submitForm();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    });

    expect(signup).toHaveBeenCalledTimes(2);
    expect(signup).toHaveBeenLastCalledWith(EMAIL, 'hunter2', NAME);
  });
});

describe('/signup — failures are generic (non-enumerating)', () => {
  it('shows a refusal as plain text, with no sign-in link in the alert', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Request failed');
    expect(alert).not.toHaveTextContent('An error occurred');
    expect(within(alert).queryByRole('link', { name: /sign in/i })).toBeNull();

    expect(router.push).not.toHaveBeenCalled();
  });

  it('still shows an unrelated failure as plain text, with no link', async () => {
    signup.mockRejectedValueOnce(new Error('Password is too short'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Password is too short');
    expect(within(screen.getByRole('alert')).queryByRole('link')).toBeNull();
  });

  it('does not branch on the resend-route error it never sees', async () => {
    signup.mockRejectedValueOnce(new Error('Email is already verified'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(screen.getByRole('alert')).toHaveTextContent('Email is already verified');
    expect(within(screen.getByRole('alert')).queryByRole('link')).toBeNull();
  });

  it('shows an unrelated failure as plain text with no link', async () => {
    signup.mockRejectedValueOnce(new Error('Password is too short'));
    render(<SignupPage />);
    fillForm();

    await submitForm();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Password is too short');
    expect(alert).not.toHaveTextContent('An error occurred');
    expect(within(alert).queryByRole('link', { name: /sign in/i })).toBeNull();
  });

  it('flags the shell as in-error state so the whole form reacts', async () => {
    signup.mockRejectedValueOnce(new Error('Request failed'));
    const { container } = render(<SignupPage />);
    fillForm();

    await submitForm();

    expect(container.querySelector('.t-input.is-error')).not.toBeNull();
  });
});

describe('/signup — the Google path', () => {
  it('is a link to the server-side redirect and does not call the register API', async () => {
    render(<SignupPage />);

    expect(googleLink()).toHaveAttribute('href', '/api/auth/google');
    expect(signUpButton()).toHaveAttribute('type', 'submit');

    fireEvent.click(googleLink());
    await settle();

    expect(signup).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('offers a route to sign in for someone who already has an account', () => {
    render(<SignupPage />);

    const links = screen.getAllByRole('link', { name: /sign in/i });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute('href', '/login');
  });
});
