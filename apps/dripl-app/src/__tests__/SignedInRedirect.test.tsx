import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AuthUser = { id: string; email: string; name: string | null; image: string | null };

const replace = vi.fn();

const router = { replace: (...args: unknown[]) => replace(...args) };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

const auth = {
  user: null as AuthUser | null,
  loading: false,
};
vi.mock('@/app/context/AuthContext', () => ({
  useAuth: () => auth,
}));

import { SignedInRedirect } from '@/components/landing/SignedInRedirect';

const SIGNED_IN: AuthUser = {
  id: 'u1',
  email: 'ada@dripl.test',
  name: 'Ada',
  image: null,
};

const DASHBOARD = '/dashboard';

beforeEach(() => {
  replace.mockClear();
  auth.user = null;
  auth.loading = false;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('SignedInRedirect', () => {
  it('renders nothing at all', () => {
    const { container } = render(<SignedInRedirect />);

    expect(container.innerHTML).toBe('');
    expect(container.textContent).toBe('');
  });

  it('replaces the landing route with the dashboard once a user is resolved', () => {
    auth.user = SIGNED_IN;
    auth.loading = false;

    render(<SignedInRedirect />);

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(DASHBOARD);
  });

  it('leaves a signed-out visitor on the landing page', () => {
    auth.user = null;
    auth.loading = false;

    render(<SignedInRedirect />);

    expect(replace).not.toHaveBeenCalled();
  });

  it('does not redirect while the session check is still outstanding', () => {
    auth.user = null;
    auth.loading = true;

    render(<SignedInRedirect />);

    expect(replace).not.toHaveBeenCalled();
  });

  it('redirects when the session check settles after the first render', () => {
    auth.user = null;
    auth.loading = true;

    const view = render(<SignedInRedirect />);
    expect(replace).not.toHaveBeenCalled();

    auth.user = SIGNED_IN;
    auth.loading = false;
    view.rerender(<SignedInRedirect />);

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(DASHBOARD);
  });

  it('does not redirect for a known user while a check is still running', () => {
    auth.user = SIGNED_IN;
    auth.loading = true;

    render(<SignedInRedirect />);

    expect(replace).not.toHaveBeenCalled();
  });

  it('redirects when only the loading flag changes for an already-known user', () => {
    auth.user = SIGNED_IN;
    auth.loading = true;

    const view = render(<SignedInRedirect />);
    expect(replace).not.toHaveBeenCalled();

    auth.loading = false;
    view.rerender(<SignedInRedirect />);

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(DASHBOARD);
  });

  it('does not redirect again on a re-render with the same session', () => {
    auth.user = SIGNED_IN;
    auth.loading = false;

    const view = render(<SignedInRedirect />);
    view.rerender(<SignedInRedirect />);
    view.rerender(<SignedInRedirect />);

    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('does not navigate when a signed-in session is lost', () => {
    auth.user = SIGNED_IN;
    auth.loading = false;

    const view = render(<SignedInRedirect />);
    expect(replace).toHaveBeenCalledTimes(1);

    auth.user = null;
    auth.loading = false;
    view.rerender(<SignedInRedirect />);

    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(DASHBOARD);
  });
});
