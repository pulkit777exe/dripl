import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OPEN_PREFERENCES_EVENT = 'dripl:open-cookie-preferences';
const STORED_KEY = 'dripl-cookie-consent';

type StoredConsent = {
  accepted: boolean;
  timestamp: number;
  preferences: { necessary: boolean; analytics: boolean; marketing: boolean };
};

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

import CookieConsent from '@/components/CookieConsent';
import SettingsPage from '@/app/settings/[section]/page';
import { getAnalyticsConsent } from '@/utils/analytics';

const ADA: MockUser = { id: 'u1', email: 'ada@dripl.test', name: 'Ada', image: null };

const ALL_ON: StoredConsent = {
  accepted: true,
  timestamp: 1,
  preferences: { necessary: true, analytics: true, marketing: true },
};

const seed = (value: StoredConsent) =>
  window.localStorage.setItem(STORED_KEY, JSON.stringify(value));

const read = (): StoredConsent | null => {
  const raw = window.localStorage.getItem(STORED_KEY);
  return raw === null ? null : (JSON.parse(raw) as StoredConsent);
};

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 250));
  });

async function mountBoth() {
  await act(async () => {
    render(<CookieConsent />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  params.current = { section: 'cookies' };
  render(<SettingsPage />);
}

function settingsCard(): HTMLElement {
  const main = document.querySelector('main');
  if (!main) throw new Error('settings main region not rendered');
  return main as HTMLElement;
}

function navButton(name: string): HTMLElement {
  const aside = document.querySelector('aside');
  if (!aside) throw new Error('settings sidebar not rendered');
  return within(aside as HTMLElement).getByRole('button', { name: new RegExp(`^${name}`, 'i') });
}

function toggleFor(name: string): HTMLElement {
  const row = screen.getByText(name).closest('div.flex.items-center.justify-between');
  if (!row) throw new Error(`no preference row for "${name}"`);
  return within(row as HTMLElement).getByRole('button');
}

const isOn = (toggle: HTMLElement): boolean =>
  toggle.querySelector('span')?.getAttribute('style')?.includes('translateX(18px)') === true;

const modalOpen = () => screen.queryByText('Cookie Preferences') !== null;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  auth.user = { ...ADA };
  auth.loading = false;
  auth.logout.mockResolvedValue(undefined);
  params.current = {};
});

afterEach(() => {
  window.localStorage.clear();
});

describe('withdrawing cookie consent', () => {
  it('opens the preferences modal from /settings/cookies with no banner in sight', async () => {
    seed(ALL_ON);
    await mountBoth();

    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
    expect(modalOpen()).toBe(false);

    fireEvent.click(within(settingsCard()).getByRole('button', { name: 'Cookie settings' }));
    await settle();

    expect(modalOpen()).toBe(true);
    expect(isOn(toggleFor('Analytics'))).toBe(true);
    expect(isOn(toggleFor('Marketing'))).toBe(true);
    expect(isOn(toggleFor('Necessary'))).toBe(true);
  });

  it('records withdrawn consent so analytics stops being enabled', async () => {
    seed(ALL_ON);
    await mountBoth();
    expect(getAnalyticsConsent()).toBe(true);

    fireEvent.click(within(settingsCard()).getByRole('button', { name: 'Cookie settings' }));
    await settle();

    fireEvent.click(toggleFor('Analytics'));
    fireEvent.click(toggleFor('Marketing'));
    fireEvent.click(screen.getByText('Save Preferences'));
    await settle();

    const saved = read();
    expect(saved).not.toBeNull();
    expect(saved?.accepted).toBe(false);
    expect(saved?.preferences).toEqual({ necessary: true, analytics: false, marketing: false });
    expect(getAnalyticsConsent()).toBe(false);
    expect(modalOpen()).toBe(false);
  });

  it('keeps the modal shut until the settings surface asks for it', async () => {
    seed(ALL_ON);
    await mountBoth();

    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
    expect(modalOpen()).toBe(false);

    await act(async () => {
      window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT));
      await new Promise(resolve => setTimeout(resolve, 250));
    });

    expect(modalOpen()).toBe(true);
  });

  it('exposes the opening as a named window event rather than a shared module', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    params.current = { section: 'cookies' };
    render(<SettingsPage />);

    fireEvent.click(within(settingsCard()).getByRole('button', { name: 'Cookie settings' }));

    expect(dispatch).toHaveBeenCalled();
    const event = dispatch.mock.calls.map(([e]) => e).find(e => e.type === OPEN_PREFERENCES_EVENT);
    expect(event).toBeDefined();
  });

  it('unsubscribes the listener when it unmounts', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const view = render(<CookieConsent />);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    view.unmount();

    expect(remove.mock.calls.map(([type]) => type)).toContain(OPEN_PREFERENCES_EVENT);
  });
});

describe('/settings — the cookies surface', () => {
  it('lists cookies in the settings nav and routes to it', () => {
    params.current = { section: 'profile' };
    render(<SettingsPage />);

    fireEvent.click(navButton('Cookies'));

    expect(router.push).toHaveBeenCalledWith('/settings/cookies');
  });

  it('marks cookies active when that section is open', () => {
    params.current = { section: 'cookies' };
    render(<SettingsPage />);

    expect(navButton('Cookies').className).toContain('bg-[#DCD5C8]');
    expect(navButton('Password').className).not.toContain('bg-[#DCD5C8]');
  });

  it('treats the privacy alias as the cookies section', () => {
    params.current = { section: 'privacy' };
    render(<SettingsPage />);

    expect(
      within(settingsCard()).getByRole('button', { name: 'Cookie settings' })
    ).toBeInTheDocument();
    expect(navButton('Cookies').className).toContain('bg-[#DCD5C8]');
  });
});
