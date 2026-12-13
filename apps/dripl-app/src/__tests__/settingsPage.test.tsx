import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';

type MockUser = { id: string; email: string; name: string | null; image: string | null };

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const auth = vi.hoisted(() => ({
  user: null as MockUser | null,
  loading: false,
  updateProfile: vi.fn(),
  refreshUser: vi.fn(),
  changePassword: vi.fn(),
  logout: vi.fn(),
}));
const params = vi.hoisted(() => ({ current: {} as { section?: string } }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useParams: () => params.current,
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => auth }));

import SettingsPage from '@/app/settings/[section]/page';

const ADA: MockUser = { id: 'u1', email: 'ada@dripl.test', name: 'Ada', image: null };

function renderSection(section?: string) {
  params.current = { section };
  return render(<SettingsPage />);
}

function sidebar() {
  return document.querySelector('aside');
}

function card(): HTMLElement {
  const main = document.querySelector('main');
  if (!main) throw new Error('settings main region not rendered');
  return main as HTMLElement;
}

function navButton(name: string): HTMLElement {
  const bar = sidebar();
  if (!bar) throw new Error('settings sidebar not rendered');
  return within(bar as HTMLElement).getByRole('button', { name: new RegExp(`^${name}`, 'i') });
}

function avatarInitials(): string[] {
  return Array.from(document.querySelectorAll('span.uppercase')).map(el => el.textContent ?? '');
}

function nameField(): HTMLInputElement {
  return screen.getByPlaceholderText('Your name') as HTMLInputElement;
}

function saveButton(): HTMLElement {
  return within(card()).getByRole('button', { name: /^save changes$|^saved$/i });
}

async function settle(): Promise<void> {
  await act(async () => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.user = { ...ADA };
  auth.loading = false;
  auth.updateProfile.mockResolvedValue(undefined);
  auth.refreshUser.mockResolvedValue(undefined);
  auth.changePassword.mockResolvedValue(undefined);
  auth.logout.mockResolvedValue(undefined);
  params.current = {};
});

describe('/settings — which section renders', () => {
  it('falls back to the account card for an unknown section', () => {
    renderSection('nonsense-section');

    expect(within(card()).getByText('What should Dripl call you?')).toBeInTheDocument();
    expect(within(card()).getByRole('button', { name: /save changes/i })).toBeInTheDocument();
    expect(within(card()).getByRole('heading', { name: 'Account' })).toBeInTheDocument();
  });

  it('treats the billing alias as the plan section', () => {
    renderSection('billing');

    expect(within(card()).getByText('Free plan')).toBeInTheDocument();
    expect(navButton('Billing').className).toContain('bg-[#DCD5C8]');
  });

  it('treats the notifications alias as the account section', () => {
    renderSection('notifications');

    expect(within(card()).getByText(ADA.email)).toBeInTheDocument();
    expect(navButton('Notifications').className).toContain('bg-[#DCD5C8]');
  });

  it('marks exactly the resolved section as active in the nav', () => {
    renderSection('font');

    expect(navButton('Font').className).toContain('bg-[#DCD5C8]');
    expect(navButton('Password').className).not.toContain('bg-[#DCD5C8]');
    expect(navButton('Account').className).not.toContain('bg-[#DCD5C8]');
  });

  it('shows a spinner instead of the shell while the session is being checked', () => {
    auth.loading = true;
    const { container } = renderSection('profile');

    expect(container.querySelector('aside')).toBeNull();
    expect(screen.queryByText('Workspace preferences')).not.toBeInTheDocument();
    expect(container.querySelector('.animate-spin')).not.toBeNull();
  });

  it('routes each nav item to its own section', () => {
    renderSection('profile');

    fireEvent.click(navButton('Password'));

    expect(router.push).toHaveBeenCalledWith('/settings/password');
  });

  it('goes back to the dashboard', () => {
    renderSection('profile');

    fireEvent.click(navButton('Back to dashboard'));

    expect(router.push).toHaveBeenCalledWith('/dashboard');
  });
});

describe('/settings — profile', () => {
  it('keeps the save control disabled until the name actually changes', () => {
    renderSection('profile');
    expect(saveButton()).toBeDisabled();

    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });
    expect(saveButton()).toBeEnabled();

    fireEvent.change(nameField(), { target: { value: 'Ada' } });
    expect(saveButton()).toBeDisabled();
  });

  it('reports a failed profile save instead of silently doing nothing', async () => {
    auth.updateProfile.mockRejectedValue(new Error('Name is too long'));
    renderSection('profile');

    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });
    fireEvent.click(saveButton());
    await settle();

    expect(screen.getByText('Name is too long')).toBeInTheDocument();
    expect(saveButton()).toHaveTextContent('Save changes');
    expect(nameField()).toHaveValue('Ada Lovelace');
  });

  it('falls back to a readable message when a profile save fails non-Error', async () => {
    auth.updateProfile.mockRejectedValue('boom');
    renderSection('profile');
    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });

    fireEvent.click(saveButton());
    await settle();

    expect(screen.getByText('Failed to update profile.')).toBeInTheDocument();
  });

  it('clears a previous failure when the next attempt succeeds', async () => {
    auth.updateProfile.mockRejectedValueOnce(new Error('Name is too long'));
    renderSection('profile');
    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });

    fireEvent.click(saveButton());
    await settle();
    expect(screen.getByText('Name is too long')).toBeInTheDocument();

    fireEvent.click(saveButton());
    await settle();

    expect(screen.queryByText('Name is too long')).not.toBeInTheDocument();
  });

  it('sends the typed name, and no name at all once the field is emptied', async () => {
    renderSection('profile');

    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });
    fireEvent.click(saveButton());
    await settle();
    expect(auth.updateProfile).toHaveBeenLastCalledWith('Ada Lovelace');

    fireEvent.change(nameField(), { target: { value: '' } });
    fireEvent.click(saveButton());
    await settle();

    expect(auth.updateProfile).toHaveBeenLastCalledWith(undefined);
  });

  it('re-reads the session after a save and reports success', async () => {
    renderSection('profile');
    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });

    fireEvent.click(saveButton());
    await settle();

    expect(auth.updateProfile).toHaveBeenCalledWith('Ada Lovelace');
    expect(auth.refreshUser).toHaveBeenCalledTimes(1);
    expect(saveButton()).toHaveTextContent(/saved/i);
  });

  it('settles back to no-changes once the saved name is reflected in the session', async () => {
    auth.updateProfile.mockImplementation((name?: string) => {
      auth.user = { ...ADA, name: name ?? null };
      return Promise.resolve();
    });
    renderSection('profile');
    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });
    expect(saveButton()).toBeEnabled();

    fireEvent.click(saveButton());
    await settle();

    expect(nameField()).toHaveValue('Ada Lovelace');
    expect(saveButton()).toBeDisabled();
  });

  it('drops the saved state so the label does not go stale', async () => {
    vi.useFakeTimers();
    try {
      renderSection('profile');
      fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });
      fireEvent.click(saveButton());
      await settle();
      expect(saveButton()).toHaveTextContent(/saved/i);

      await act(async () => {
        vi.advanceTimersByTime(1_800);
      });

      expect(saveButton()).toHaveTextContent(/save changes/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the avatar when the account has one, and an initial when it does not', () => {
    const { unmount } = renderSection('profile');
    expect(screen.queryAllByAltText('Ada')).toHaveLength(0);
    expect(screen.queryByText('From Google account')).not.toBeInTheDocument();
    expect(avatarInitials()).toEqual(['A', 'A']);
    unmount();

    auth.user = { ...ADA, image: '/avatar.png' };
    renderSection('profile');

    expect(screen.getAllByAltText('Ada')).toHaveLength(2);
    expect(screen.getAllByAltText('Ada')[0]!.getAttribute('src')).toContain('avatar.png');
    expect(screen.getByText('From Google account')).toBeInTheDocument();
    expect(avatarInitials()).toEqual([]);
  });

  it('falls back through the email initial to a placeholder with no user at all', () => {
    const nameless = renderSection('profile');
    auth.user = { ...ADA, name: null };
    nameless.rerender(<SettingsPage />);
    expect(avatarInitials()).toEqual(['a', 'a']);

    auth.user = null;
    nameless.rerender(<SettingsPage />);
    expect(avatarInitials()).toEqual(['U', 'U']);
  });

  it('renders signed-out fallbacks rather than undefined', () => {
    auth.user = null;
    renderSection('account');

    expect(screen.getAllByText('Account').length).toBeGreaterThan(0);
    expect(screen.getByText('No email connected')).toBeInTheDocument();
    expect(within(card()).getByText('No email available')).toBeInTheDocument();
  });
});

it('labels the avatar when the account has an image but no name', () => {
  auth.user = { ...ADA, name: null, image: '/avatar.png' };
  renderSection('profile');

  expect(screen.getAllByAltText('Account')).toHaveLength(1);
  expect(screen.getAllByAltText('Profile')).toHaveLength(1);
});

describe('/settings — password', () => {
  function passwordField(placeholder: string): HTMLInputElement {
    return within(card()).getByPlaceholderText(placeholder) as HTMLInputElement;
  }

  function changeButton(): HTMLElement {
    return within(card()).getByRole('button', { name: /^change password$|^changed$/i });
  }

  function fillPasswords(newPassword = 'longenough1', confirm = 'longenough1') {
    fireEvent.change(passwordField('Enter current password'), {
      target: { value: 'hunter2' },
    });
    fireEvent.change(passwordField('Minimum 8 characters'), { target: { value: newPassword } });
    fireEvent.change(passwordField('Confirm password'), { target: { value: confirm } });
  }

  it('keeps the control disabled until all three fields are filled', () => {
    renderSection('password');
    expect(changeButton()).toBeDisabled();

    fireEvent.change(passwordField('Enter current password'), { target: { value: 'hunter2' } });
    fireEvent.change(passwordField('Minimum 8 characters'), { target: { value: 'longenough1' } });
    expect(changeButton()).toBeDisabled();

    fireEvent.change(passwordField('Confirm password'), { target: { value: 'longenough1' } });
    expect(changeButton()).toBeEnabled();
  });

  it('refuses a new password under the minimum length without calling the API', async () => {
    renderSection('password');
    fillPasswords('short', 'short');

    fireEvent.click(changeButton());
    await settle();

    expect(auth.changePassword).not.toHaveBeenCalled();
    expect(
      within(card()).getByText('New password must be at least 8 characters.')
    ).toBeInTheDocument();
  });

  it('refuses mismatched passwords without calling the API', async () => {
    renderSection('password');
    fillPasswords('longenough1', 'longenough2');

    fireEvent.click(changeButton());
    await settle();

    expect(auth.changePassword).not.toHaveBeenCalled();
    expect(within(card()).getByText('Passwords do not match.')).toBeInTheDocument();
  });

  it('keeps every field on screen when the server refuses the change', async () => {
    auth.changePassword.mockRejectedValue(new Error('Current password is incorrect'));
    renderSection('password');
    fillPasswords();

    fireEvent.click(changeButton());
    await settle();

    expect(within(card()).getByText('Current password is incorrect')).toBeInTheDocument();
    expect(passwordField('Enter current password')).toHaveValue('hunter2');
    expect(passwordField('Minimum 8 characters')).toHaveValue('longenough1');
    expect(passwordField('Confirm password')).toHaveValue('longenough1');
    expect(changeButton()).toBeEnabled();
  });

  it('allows a retry after a refused change', async () => {
    auth.changePassword.mockRejectedValueOnce(new Error('Current password is incorrect'));
    renderSection('password');
    fillPasswords();

    fireEvent.click(changeButton());
    await settle();
    expect(within(card()).getByText('Current password is incorrect')).toBeInTheDocument();

    fireEvent.change(passwordField('Enter current password'), { target: { value: 'correct' } });
    fireEvent.click(changeButton());
    await settle();

    expect(auth.changePassword).toHaveBeenCalledTimes(2);
    expect(auth.changePassword).toHaveBeenLastCalledWith('correct', 'longenough1');
    expect(within(card()).getByText('Password changed successfully.')).toBeInTheDocument();
  });

  it('clears the fields and reports success once the change is accepted', async () => {
    renderSection('password');
    fillPasswords();

    fireEvent.click(changeButton());
    await settle();

    expect(auth.changePassword).toHaveBeenCalledWith('hunter2', 'longenough1');
    expect(within(card()).getByText('Password changed successfully.')).toBeInTheDocument();
    expect(passwordField('Enter current password')).toHaveValue('');
    expect(passwordField('Minimum 8 characters')).toHaveValue('');
    expect(passwordField('Confirm password')).toHaveValue('');
    expect(changeButton()).toHaveTextContent(/changed/i);
  });

  it('drops the success state so the control is not latched as done', async () => {
    vi.useFakeTimers();
    try {
      renderSection('password');
      fillPasswords();
      fireEvent.click(changeButton());
      await settle();
      expect(within(card()).getByText('Password changed successfully.')).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(1_800);
      });

      expect(within(card()).queryByText('Password changed successfully.')).not.toBeInTheDocument();
      expect(changeButton()).toHaveTextContent(/change password/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a readable message for a non-Error rejection', async () => {
    auth.changePassword.mockRejectedValue('nope');
    renderSection('password');
    fillPasswords();

    fireEvent.click(changeButton());
    await settle();

    expect(within(card()).getByText('Failed to change password.')).toBeInTheDocument();
  });
});

describe('/settings — font preferences', () => {
  function fontOption(name: string): HTMLElement {
    return within(card()).getByRole('button', { name: new RegExp(name, 'i') });
  }

  it('starts from the font the canvas is already using', () => {
    localStorage.setItem('dripl_canvas_font', 'mono');
    renderSection('font');

    expect(fontOption('Monospace').className).toContain('border-[#0E6655]');
    expect(fontOption('Caveat').className).not.toContain('border-[#0E6655]');
  });

  it('defaults to the handwritten font when nothing is stored', () => {
    renderSection('font');

    expect(fontOption('Caveat').className).toContain('border-[#0E6655]');
  });

  it('writes the chosen font to the key the canvas reads', async () => {
    renderSection('font');
    fireEvent.click(fontOption('Georgia'));

    fireEvent.click(within(card()).getByRole('button', { name: /save preferences/i }));
    await settle();

    expect(localStorage.getItem('dripl_canvas_font')).toBe('serif');
    expect(
      within(card()).getByRole('button', { name: /saved|save preferences/i })
    ).toHaveTextContent(/saved/i);
  });

  it('does not write anything until the choice is saved', () => {
    localStorage.setItem('dripl_canvas_font', 'mono');
    renderSection('font');

    fireEvent.click(fontOption('Georgia'));

    expect(localStorage.getItem('dripl_canvas_font')).toBe('mono');
  });

  it('drops the saved state so the label does not go stale', async () => {
    vi.useFakeTimers();
    try {
      renderSection('font');
      fireEvent.click(within(card()).getByRole('button', { name: /save preferences/i }));
      await settle();
      expect(within(card()).getByRole('button', { name: /saved/i })).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(1_800);
      });

      expect(within(card()).getByRole('button', { name: /save preferences/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('/settings — signing out', () => {
  function sidebarLogout(): HTMLElement {
    const bar = sidebar();
    if (!bar) throw new Error('settings sidebar not rendered');
    return within(bar as HTMLElement).getByRole('button', { name: /log out/i });
  }

  it('signs out and then returns to the login page', async () => {
    renderSection('account');
    const order: string[] = [];
    auth.logout.mockImplementation(async () => {
      order.push('logout');
    });
    router.push.mockImplementation(() => {
      order.push('push');
    });

    fireEvent.click(within(card()).getByRole('button', { name: /log out/i }));
    await settle();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['logout', 'push']);
    expect(router.push).toHaveBeenCalledWith('/login');
  });

  it('signs out from the sidebar control as well', async () => {
    renderSection('profile');

    fireEvent.click(sidebarLogout());
    await settle();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/login');
  });

  it('LABELLED signs out on a single click, with no confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      renderSection('account');

      fireEvent.click(within(card()).getByRole('button', { name: /log out/i }));
      await settle();

      expect(confirm).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(auth.logout).toHaveBeenCalledTimes(1);
    } finally {
      confirm.mockRestore();
    }
  });
});

describe('/settings — leaving with unsaved changes', () => {
  it('LABELLED discards an unsaved name on navigation without warning or saving', () => {
    renderSection('profile');
    fireEvent.change(nameField(), { target: { value: 'Ada Lovelace' } });

    fireEvent.click(navButton('Font'));

    expect(router.push).toHaveBeenCalledWith('/settings/font');
    expect(auth.updateProfile).not.toHaveBeenCalled();
    expect(nameField()).toHaveValue('Ada Lovelace');
  });
});
