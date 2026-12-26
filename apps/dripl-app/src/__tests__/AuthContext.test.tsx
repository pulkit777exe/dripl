import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, renderHook, act, waitFor } from '@testing-library/react';
import { DriplElementSchema, type DriplElement } from '@dripl/common';
import { recoverRoomDraft, saveRoomDraft } from '@/lib/collab/roomDraft';
import { LOCAL_CANVAS_STORAGE_KEYS } from '@/utils/localCanvasStorage';

const api = {
  me: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  googleLogin: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  verifyEmail: vi.fn(),
  resendVerification: vi.fn(),
  updateProfile: vi.fn(),
  changePassword: vi.fn(),
};

const push = vi.fn();

vi.mock('@/lib/api', () => ({
  apiClient: {
    me: (...args: unknown[]) => api.me(...args),
    login: (...args: unknown[]) => api.login(...args),
    register: (...args: unknown[]) => api.register(...args),
    logout: (...args: unknown[]) => api.logout(...args),
    googleLogin: (...args: unknown[]) => api.googleLogin(...args),
    forgotPassword: (...args: unknown[]) => api.forgotPassword(...args),
    resetPassword: (...args: unknown[]) => api.resetPassword(...args),
    verifyEmail: (...args: unknown[]) => api.verifyEmail(...args),
    resendVerification: (...args: unknown[]) => api.resendVerification(...args),
    updateProfile: (...args: unknown[]) => api.updateProfile(...args),
    changePassword: (...args: unknown[]) => api.changePassword(...args),
  },
}));

const router = { push: (...args: unknown[]) => push(...args) };
const nav = { pathname: '/dashboard' };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => nav.pathname,
}));

import { AuthProvider, useAuth } from '@/app/context/AuthContext';

const USER = {
  id: 'u1',
  email: 'a@b.test',
  name: 'Ada',
  image: null,
};

function wrapper({ children }: { children: React.ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>;
}

async function mount() {
  const view = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  return view;
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.pathname = '/dashboard';
  api.me.mockResolvedValue({ user: USER });
  api.logout.mockResolvedValue(undefined);
});

describe('useAuth outside a provider', () => {
  it('throws a named error rather than handing back undefined', () => {
    expect(() => renderHook(() => useAuth())).toThrow(
      'useAuth must be used within an AuthProvider'
    );
  });
});

describe('AuthProvider session check', () => {
  it('reports loading on its very first render, before the session check resolves', () => {
    let release: (v: unknown) => void = () => {};
    api.me.mockReturnValue(
      new Promise(resolve => {
        release = resolve;
      })
    );

    const seen: boolean[] = [];
    function Probe() {
      seen.push(useAuth().loading);
      return null;
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    expect(seen[0]).toBe(true);

    act(() => release({ user: USER }));
  });

  it('exposes the signed-in user once the check succeeds', async () => {
    const { result } = await mount();

    expect(api.me).toHaveBeenCalledTimes(1);
    expect(result.current.user).toEqual(USER);
    expect(result.current.loading).toBe(false);
  });

  it('treats a failed session check as signed out, not as an error', async () => {
    api.me.mockRejectedValue(new Error('401'));

    const { result } = await mount();

    expect(result.current.user).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('clears loading even when the session check throws', async () => {
    api.me.mockRejectedValue(new Error('network down'));

    const { result } = await mount();

    expect(result.current.loading).toBe(false);
  });

  it('checks the session exactly once per mount', async () => {
    const { rerender } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(api.me).toHaveBeenCalledTimes(1));

    rerender();
    rerender();

    expect(api.me).toHaveBeenCalledTimes(1);
  });

  it('does not call the API on a public page', async () => {
    nav.pathname = '/';

    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(api.me).not.toHaveBeenCalled();
    expect(result.current.user).toBeNull();
  });

  it('checks the session when navigating from a public page to a protected one', async () => {
    nav.pathname = '/';
    const view = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(view.result.current.loading).toBe(false));
    expect(api.me).not.toHaveBeenCalled();

    nav.pathname = '/dashboard';
    view.rerender();

    await waitFor(() => expect(api.me).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.result.current.user).toEqual(USER));
  });
});

describe('AuthProvider login and signup', () => {
  it('adopts the user returned by a successful login', async () => {
    api.login.mockResolvedValue({ user: USER });
    const { result } = await mount();

    await act(async () => {
      await result.current.login('a@b.test', 'hunter2');
    });

    expect(api.login).toHaveBeenCalledWith({ email: 'a@b.test', password: 'hunter2' });
    expect(result.current.user).toEqual(USER);
  });

  it('propagates a rejected login so the form can show it', async () => {
    api.me.mockRejectedValue(new Error('401'));
    api.login.mockRejectedValue(new Error('Invalid credentials'));
    const { result } = await mount();

    await expect(
      act(async () => {
        await result.current.login('a@b.test', 'wrong');
      })
    ).rejects.toThrow('Invalid credentials');

    expect(result.current.user).toBeNull();
  });

  it('adopts the user when signup returns one', async () => {
    api.register.mockResolvedValue({ user: USER, pendingVerification: false });
    const { result } = await mount();

    let returned: { pendingVerification?: boolean } | undefined;
    await act(async () => {
      returned = await result.current.signup('a@b.test', 'hunter2', 'Ada');
    });

    expect(api.register).toHaveBeenCalledWith({
      email: 'a@b.test',
      password: 'hunter2',
      name: 'Ada',
    });
    expect(result.current.user).toEqual(USER);
    expect(returned).toEqual({ pendingVerification: false });
  });

  it('does not adopt a user when signup is pending email verification', async () => {
    api.me.mockRejectedValue(new Error('401'));
    api.register.mockResolvedValue({ pendingVerification: true });
    const { result } = await mount();

    let returned: { pendingVerification?: boolean } | undefined;
    await act(async () => {
      returned = await result.current.signup('a@b.test', 'hunter2');
    });

    expect(returned).toEqual({ pendingVerification: true });
    expect(result.current.user).toBeNull();
  });

  it('does not sign out an existing session when a second signup is pending', async () => {
    api.me.mockResolvedValue({ user: USER });
    const { result } = await mount();
    expect(result.current.user).toEqual(USER);

    api.register.mockResolvedValue({ pendingVerification: true });
    await act(async () => {
      await result.current.signup('other@b.test', 'hunter2');
    });

    expect(result.current.user).toEqual(USER);
  });
});

describe('AuthProvider logout', () => {
  it('clears the user and returns to the root', async () => {
    const { result } = await mount();
    expect(result.current.user).toEqual(USER);

    await act(async () => {
      await result.current.logout();
    });

    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(result.current.user).toBeNull();
    expect(push).toHaveBeenCalledWith('/');
  });

  it('clears the user even when the logout request fails', async () => {
    api.logout.mockRejectedValue(new Error('401 Unauthorized'));
    const { result } = await mount();

    await act(async () => {
      await result.current.logout().catch(() => undefined);
    });

    expect(result.current.user).toBeNull();
    expect(push).toHaveBeenCalledWith('/');
  });

  it('clears this tab’s room drafts while preserving guest scratch work', async () => {
    const { result } = await mount();
    const scope = { roomId: 'room-1', userId: USER.id };
    const otherScope = { roomId: 'room-2', userId: 'another-user' };
    const shape = DriplElementSchema.parse({
      id: 'rectangle',
      type: 'rectangle',
      x: 0,
      y: 0,
      width: 50,
      height: 50,
    }) as DriplElement;
    saveRoomDraft(scope, [], [shape]);
    saveRoomDraft(otherScope, [], [shape]);
    expect(recoverRoomDraft(scope, [])).toHaveLength(1);
    expect(recoverRoomDraft(otherScope, [])).toHaveLength(1);

    const guestKey = LOCAL_CANVAS_STORAGE_KEYS.STRUCTURED;
    const guestScene = JSON.stringify({ elements: [shape] });
    localStorage.setItem(guestKey, guestScene);
    try {
      await act(async () => {
        await result.current.logout();
      });

      expect(recoverRoomDraft(scope, [])).toBeUndefined();
      expect(recoverRoomDraft(otherScope, [])).toBeUndefined();
      expect(localStorage.getItem(guestKey)).toBe(guestScene);
    } finally {
      sessionStorage.clear();
      localStorage.removeItem(guestKey);
    }
  });

  it('still propagates the failure after signing out', async () => {
    api.logout.mockRejectedValue(new Error('network down'));
    const { result } = await mount();

    await expect(
      act(async () => {
        await result.current.logout();
      })
    ).rejects.toThrow('network down');
  });
});

describe('AuthProvider profile', () => {
  it('replaces the whole user from the update response', async () => {
    const renamed = { ...USER, name: 'Ada Lovelace', image: 'https://x.test/a.png' };
    api.updateProfile.mockResolvedValue({ user: renamed });
    const { result } = await mount();

    await act(async () => {
      await result.current.updateProfile('Ada Lovelace', 'https://x.test/a.png');
    });

    expect(result.current.user).toEqual(renamed);
  });

  it('replaces rather than merges, so a field the server omits does not survive', async () => {
    api.updateProfile.mockResolvedValue({ user: { id: USER.id, email: USER.email } });
    const { result } = await mount();
    expect(result.current.user).toEqual(USER);

    await act(async () => {
      await result.current.updateProfile('Ada Lovelace');
    });

    expect(result.current.user).toEqual({ id: USER.id, email: USER.email });
    expect(result.current.user?.name).toBeUndefined();
  });

  it('leaves the user alone when a profile update fails', async () => {
    api.updateProfile.mockRejectedValue(new Error('too large'));
    const { result } = await mount();

    await act(async () => {
      await result.current.updateProfile('Ada Lovelace').catch(() => undefined);
    });

    expect(result.current.user).toEqual(USER);
  });
});

describe('AuthProvider pass-through calls', () => {
  it('forwards every argument verbatim', async () => {
    api.googleLogin.mockResolvedValue({ user: USER });
    api.forgotPassword.mockResolvedValue({ ok: true });
    api.resetPassword.mockResolvedValue({ ok: true });
    api.verifyEmail.mockResolvedValue({ message: 'ok' });
    api.resendVerification.mockResolvedValue({ ok: true });
    api.changePassword.mockResolvedValue({ ok: true });

    const { result } = await mount();

    await act(async () => {
      await result.current.googleLogin('google-token');
      await result.current.forgotPassword('a@b.test');
      await result.current.resetPassword('reset-token', 'new-password');
      await result.current.verifyEmail('verify-token');
      await result.current.resendVerification('a@b.test');
      await result.current.changePassword('old-password', 'new-password');
    });

    expect(api.googleLogin).toHaveBeenCalledWith({ token: 'google-token' });
    expect(api.forgotPassword).toHaveBeenCalledWith({ email: 'a@b.test' });
    expect(api.resetPassword).toHaveBeenCalledWith({
      token: 'reset-token',
      password: 'new-password',
    });
    expect(api.verifyEmail).toHaveBeenCalledWith({ token: 'verify-token' });
    expect(api.resendVerification).toHaveBeenCalledWith({ email: 'a@b.test' });
    expect(api.changePassword).toHaveBeenCalledWith({
      currentPassword: 'old-password',
      newPassword: 'new-password',
    });
  });

  it('does not touch the session for a password reset', async () => {
    api.resetPassword.mockResolvedValue({ ok: true });
    const { result } = await mount();
    api.me.mockClear();

    await act(async () => {
      await result.current.resetPassword('t', 'p');
      await result.current.verifyEmail('t');
      await result.current.forgotPassword('a@b.test');
      await result.current.resendVerification('a@b.test');
    });

    expect(result.current.user).toEqual(USER);
    expect(api.me).not.toHaveBeenCalled();
  });

  it('adopts the user from a Google sign-in', async () => {
    api.googleLogin.mockResolvedValue({ user: USER });
    const { result } = await mount();

    await act(async () => {
      await result.current.googleLogin('google-token');
    });

    expect(result.current.user).toEqual(USER);
  });

  it('re-checks the session on demand', async () => {
    const { result } = await mount();
    const changed = { ...USER, name: 'Renamed' };
    api.me.mockResolvedValue({ user: changed });

    await act(async () => {
      await result.current.refreshUser();
    });

    expect(result.current.user).toEqual(changed);
    expect(api.me).toHaveBeenCalledTimes(2);
  });

  it('signs the user out when an on-demand re-check finds no session', async () => {
    const { result } = await mount();
    expect(result.current.user).toEqual(USER);

    api.me.mockRejectedValue(new Error('401'));
    await act(async () => {
      await result.current.refreshUser();
    });

    expect(result.current.user).toBeNull();
  });
});

describe('AuthProvider legacy surface', () => {
  it('exposes an inert token surface', async () => {
    const { result } = await mount();

    expect(result.current.token).toBeNull();
    await expect(result.current.generateToken()).resolves.toBe('');
    await expect(result.current.validateToken('anything')).resolves.toBe(false);
  });

  it('keeps the context value referentially stable when nothing changed', async () => {
    const { result, rerender } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const first = result.current;

    rerender();
    rerender();

    expect(result.current).toBe(first);
  });
});
