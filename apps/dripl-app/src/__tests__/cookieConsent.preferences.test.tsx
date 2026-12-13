import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CookieConsent from '@/components/CookieConsent';

const STORED_KEY = 'dripl-cookie-consent';

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 250));
  });

const stored = (value: unknown) => window.localStorage.setItem(STORED_KEY, JSON.stringify(value));

async function renderBanner() {
  window.localStorage.clear();
  await act(async () => {
    render(<CookieConsent />);
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  screen.getByText('Accept All');
}

async function openPreferences() {
  fireEvent.click(screen.getByText('Manage preferences'));
  await settle();
}

const written = (spy: ReturnType<typeof vi.spyOn<Storage, 'setItem'>>) =>
  spy.mock.calls.find(([key]) => key === STORED_KEY)?.[1];

const toggleFor = (name: string) => {
  const row = screen.getByText(name).closest('div.flex.items-center.justify-between');
  if (!row) throw new Error(`no preference row for "${name}"`);
  return within(row as HTMLElement).getByRole('button');
};

const isOn = (toggle: HTMLElement) =>
  toggle.querySelector('span')?.getAttribute('style')?.includes('translateX(18px)');

const closeButton = () => {
  const heading = screen.getByText('Cookie Preferences');
  const header = heading.parentElement?.parentElement;
  if (!header) throw new Error('no modal header');
  return within(header).getByRole('button');
};

describe('CookieConsent preferences', () => {
  let setItem: ReturnType<typeof vi.spyOn<Storage, 'setItem'>>;

  beforeEach(() => {
    window.localStorage.clear();
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('starts every optional category off, with necessary forced on', async () => {
    await renderBanner();
    await openPreferences();

    expect(isOn(toggleFor('Necessary'))).toBe(true);
    expect(isOn(toggleFor('Analytics'))).toBe(false);
    expect(isOn(toggleFor('Marketing'))).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('restores stored preferences instead of the defaults', async () => {
    stored({
      accepted: true,
      timestamp: 1,
      preferences: { necessary: true, analytics: true, marketing: false },
    });
    await act(async () => {
      render(<CookieConsent />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
    expect(screen.queryByText('Cookie Preferences')).not.toBeInTheDocument();
    setItem.mockClear();
    await act(async () => {
      render(<CookieConsent />);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(written(setItem)).toBeUndefined();
  });

  it('toggles an optional category and leaves the other one alone', async () => {
    await renderBanner();
    await openPreferences();

    fireEvent.click(toggleFor('Analytics'));
    expect(isOn(toggleFor('Analytics'))).toBe(true);
    expect(isOn(toggleFor('Marketing'))).toBe(false);

    fireEvent.click(toggleFor('Analytics'));
    expect(isOn(toggleFor('Analytics'))).toBe(false);
  });

  it('refuses to toggle the necessary category, and still saves the rest', async () => {
    await renderBanner();
    await openPreferences();

    const necessary = toggleFor('Necessary');
    expect(necessary).toBeDisabled();
    fireEvent.click(necessary);
    expect(isOn(necessary)).toBe(true);

    fireEvent.click(toggleFor('Marketing'));
    fireEvent.click(screen.getByText('Save Preferences'));
    await settle();

    const raw = written(setItem);
    expect(raw).toBeDefined();
    const saved = JSON.parse(raw as string) as { preferences: Record<string, boolean> };
    expect(saved.preferences).toEqual({ necessary: true, analytics: false, marketing: true });
    expect(screen.queryByText('Cookie Preferences')).not.toBeInTheDocument();
  });

  it('records accepted only when analytics or marketing is on', async () => {
    const rows: Array<[Record<string, boolean>, boolean]> = [
      [{ analytics: true, marketing: false }, true],
      [{ analytics: false, marketing: true }, true],
      [{ analytics: false, marketing: false }, false],
    ];

    for (const [prefs, accepted] of rows) {
      window.localStorage.clear();
      setItem.mockClear();
      await renderBanner();
      await openPreferences();
      for (const name of ['Analytics', 'Marketing'] as const) {
        if (prefs[name.toLowerCase() as 'analytics' | 'marketing']) {
          fireEvent.click(toggleFor(name));
        }
      }
      fireEvent.click(screen.getByText('Save Preferences'));
      await settle();

      const raw = written(setItem);
      expect(raw).toBeDefined();
      const saved = JSON.parse(raw as string) as { accepted: boolean };
      expect(saved.accepted).toBe(accepted);
    }
  });

  it('closes on the header X without recording anything', async () => {
    await renderBanner();
    await openPreferences();

    fireEvent.click(closeButton());
    await settle();

    expect(screen.queryByText('Cookie Preferences')).not.toBeInTheDocument();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('closes on Cancel without recording anything', async () => {
    await renderBanner();
    await openPreferences();
    fireEvent.click(toggleFor('Analytics'));

    fireEvent.click(screen.getByText('Cancel'));
    await settle();

    expect(screen.queryByText('Cookie Preferences')).not.toBeInTheDocument();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('stays open when the panel itself is clicked', async () => {
    await renderBanner();
    await openPreferences();

    const panel = screen.getByText(/Manage your cookie preferences/).parentElement as HTMLElement;
    fireEvent.click(panel);
    await settle();

    expect(screen.queryByText('Cookie Preferences')).toBeInTheDocument();
  });

  it('dismisses the banner with its own close button, recording nothing', async () => {
    await renderBanner();

    fireEvent.click(screen.getByLabelText('Dismiss cookie notice'));
    await settle();

    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(STORED_KEY)).toBeNull();
  });

  it('accept-all records every category on and closes the banner', async () => {
    await renderBanner();

    fireEvent.click(screen.getByText('Accept All'));
    await settle();

    const raw = written(setItem);
    expect(raw).toBeDefined();
    const saved = JSON.parse(raw as string) as {
      accepted: boolean;
      preferences: Record<string, boolean>;
    };
    expect(saved.accepted).toBe(true);
    expect(saved.preferences).toEqual({ necessary: true, analytics: true, marketing: true });
    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
  });

  it('closes the banner as well as the modal after saving', async () => {
    await renderBanner();
    await openPreferences();
    expect(screen.queryByText('Cookie Notice')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Save Preferences'));
    await settle();

    expect(screen.queryByText('Cookie Preferences')).not.toBeInTheDocument();
    expect(screen.queryByText('Cookie Notice')).not.toBeInTheDocument();
  });
});
