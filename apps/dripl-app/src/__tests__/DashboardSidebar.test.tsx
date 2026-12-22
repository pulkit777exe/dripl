import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DashboardSidebar } from '@/components/dashboard/DashboardSidebar';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const nav = vi.hoisted(() => ({ pathname: '/dashboard' }));
const auth = vi.hoisted(() => ({
  user: {
    id: 'me',
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    image: null as string | null,
  } as { id: string; email: string; name: string | null; image: string | null } | null,
  logout: vi.fn(async () => {}),
}));
const api = vi.hoisted(() => ({ listFiles: vi.fn() }));
const theme = vi.hoisted(() => ({ resolvedTheme: 'light', setTheme: vi.fn() }));
vi.mock('next-themes', () => ({ useTheme: () => theme }));

vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => nav.pathname }));
vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/lib/api', () => ({ apiClient: api }));

function usage(total: number) {
  return { files: [], total, page: 1, limit: 1 };
}

async function settle(): Promise<void> {
  await act(async () => {});
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

function usageCard(): HTMLElement {
  const label = screen.getByText(/free plan usage/i);
  const card = label.parentElement?.parentElement;
  if (!(card instanceof HTMLElement)) throw new Error('usage card not rendered');
  return card;
}

function usageFill(): HTMLElement {
  const track = usageCard().children[1];
  const fill = track?.firstElementChild;
  if (!(fill instanceof HTMLElement)) throw new Error('usage fill not rendered');
  return fill;
}

function accountMenu(): HTMLElement {
  const menu = document.querySelector('.t-dropdown');
  if (!(menu instanceof HTMLElement)) throw new Error('account menu not rendered');
  return menu;
}

const queryAccountMenu = () => document.querySelector('.t-dropdown');

const accountToggle = () => screen.getByRole('button', { name: 'Account menu' });

async function openAccountMenu(): Promise<HTMLElement> {
  fireEvent.click(accountToggle());
  await settle();
  expect(accountMenu()).toHaveClass('is-open');
  return accountMenu();
}

function withDropdownCloseDuration(value: string): void {
  const original = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation(element => {
    const style = original(element);
    if (element !== document.documentElement) return style;
    return new Proxy(style, {
      get(target, property) {
        if (property !== 'getPropertyValue') {
          const found = Reflect.get(target, property);
          return typeof found === 'function' ? found.bind(target) : found;
        }
        return (name: string) =>
          name === '--dropdown-close-dur' ? value : target.getPropertyValue(name);
      },
    });
  });
}

const navLink = (label: string) => screen.getByRole('link', { name: new RegExp(label, 'i') });

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useFakeTimers();
  document.documentElement.style.removeProperty('--dropdown-close-dur');
  auth.user = { id: 'me', email: 'ada@example.com', name: 'Ada Lovelace', image: null };
  nav.pathname = '/dashboard';
  api.listFiles.mockResolvedValue(usage(0));
});

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.style.removeProperty('--dropdown-close-dur');
});

describe('DashboardSidebar — plan usage meter', () => {
  it('reads the account total from a single fetch on mount', async () => {
    api.listFiles.mockResolvedValue(usage(2));

    render(<DashboardSidebar />);
    await settle();

    expect(api.listFiles).toHaveBeenCalledTimes(1);
    expect(api.listFiles).toHaveBeenCalledWith({ page: 1, limit: 1 });
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '67%' });
  });

  it('does not double-count when two refreshes resolve', async () => {
    api.listFiles.mockResolvedValue(usage(2));
    render(<DashboardSidebar />);
    await settle();
    expect(screen.getByText('2/3')).toBeInTheDocument();

    window.dispatchEvent(new Event('dripl:files-changed'));
    await settle();
    window.dispatchEvent(new Event('dripl:files-changed'));
    await settle();

    expect(api.listFiles).toHaveBeenCalledTimes(3);
    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '67%' });
  });

  it('reports the fresh count after a file is created', async () => {
    api.listFiles.mockResolvedValueOnce(usage(2)).mockResolvedValueOnce(usage(3));
    render(<DashboardSidebar />);
    await settle();
    expect(screen.getByText('2/3')).toBeInTheDocument();

    window.dispatchEvent(new CustomEvent('dripl:files-changed'));
    await settle();

    expect(screen.getByText('3/3')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '100%' });
  });

  it('refreshes when the window regains focus', async () => {
    api.listFiles.mockResolvedValueOnce(usage(1)).mockResolvedValueOnce(usage(2));
    render(<DashboardSidebar />);
    await settle();

    window.dispatchEvent(new Event('focus'));
    await settle();

    expect(api.listFiles).toHaveBeenCalledTimes(2);
    expect(screen.getByText('2/3')).toBeInTheDocument();
  });

  it('stops listening once it is unmounted', async () => {
    const { unmount } = render(<DashboardSidebar />);
    await settle();
    expect(api.listFiles).toHaveBeenCalledTimes(1);

    unmount();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('dripl:files-changed'));
    await settle();

    expect(api.listFiles).toHaveBeenCalledTimes(1);
  });

  it('shows an empty meter and fetches nothing while signed out', async () => {
    auth.user = null;

    render(<DashboardSidebar />);
    await settle();

    expect(api.listFiles).not.toHaveBeenCalled();
    expect(screen.getByText('0/3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /log out/i })).not.toBeInTheDocument();
  });

  it('keeps the previous count when a refresh fails', async () => {
    api.listFiles.mockResolvedValueOnce(usage(2)).mockRejectedValueOnce(new Error('network down'));
    render(<DashboardSidebar />);
    await settle();

    window.dispatchEvent(new Event('focus'));
    await settle();

    expect(screen.getByText('2/3')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '67%' });
  });

  it('shows a loading marker while a refresh is in flight, then the count', async () => {
    let release: (value: ReturnType<typeof usage>) => void = () => {};
    api.listFiles.mockReturnValue(new Promise(resolve => (release = resolve)));
    render(<DashboardSidebar />);
    await settle();

    expect(screen.getByText('...')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '0%' });

    release(usage(3));
    await settle();

    expect(screen.queryByText('...')).not.toBeInTheDocument();
    expect(screen.getByText('3/3')).toBeInTheDocument();
  });

  it('clamps the meter at a hundred percent', async () => {
    api.listFiles.mockResolvedValue(usage(7));
    render(<DashboardSidebar />);
    await settle();

    expect(screen.getByText('7/3')).toBeInTheDocument();
    expect(usageFill()).toHaveStyle({ width: '100%' });
  });
});

describe('DashboardSidebar — navigation', () => {
  it('links to the room hub, templates and the shape library', async () => {
    nav.pathname = '/teams';
    render(<DashboardSidebar />);
    await settle();

    expect(navLink('Rooms')).toHaveAttribute('href', '/teams');
    expect(navLink('Rooms')).toHaveAttribute('aria-current', 'page');
    expect(navLink('Templates')).toHaveAttribute('href', '/templates');
    expect(navLink('Shape library')).toHaveAttribute('href', '/library');
  });

  it('marks the current route active', () => {
    nav.pathname = '/dashboard/folders';
    render(<DashboardSidebar />);

    expect(navLink('Shared with me')).toHaveClass('bg-accent');
    expect(navLink('Collections')).toHaveAttribute('href', '/dashboard/collections');
    expect(navLink('All Files')).not.toHaveClass('bg-accent');
  });

  it('routes the new-canvas action to the local editor', () => {
    render(<DashboardSidebar />);

    fireEvent.click(screen.getByRole('button', { name: /open local canvas/i }));

    expect(router.push).toHaveBeenCalledWith('/canvas');
  });
});

describe('DashboardSidebar — account card', () => {
  it('renders no account links before the menu is opened', () => {
    render(<DashboardSidebar />);

    expect(screen.queryByRole('link', { name: /^billing$/i })).not.toBeInTheDocument();
  });

  it('opens the account menu with its links', async () => {
    render(<DashboardSidebar />);

    const menu = await openAccountMenu();

    expect(menu).toHaveClass('is-open');
    for (const label of ['Account', 'Billing', 'Notifications']) {
      expect(
        within(menu).getByRole('link', { name: new RegExp(`^${label}$`, 'i') })
      ).toBeInTheDocument();
    }
  });

  it('holds the menu open while it animates closed', async () => {
    render(<DashboardSidebar />);
    await openAccountMenu();

    fireEvent.click(accountToggle());
    await settle();
    expect(accountMenu()).toHaveClass('is-closing');
    expect(accountMenu().querySelector('a[href="/settings/billing"]')).toBeInTheDocument();
    expect(accountMenu()).toHaveAttribute('inert');

    await advance(149);
    expect(accountMenu().querySelector('a[href="/settings/billing"]')).toBeInTheDocument();
    expect(accountMenu()).toHaveAttribute('inert');

    await advance(1);
    expect(queryAccountMenu()).toBeNull();
  });

  it('honours the CSS close duration', async () => {
    withDropdownCloseDuration('400ms');

    render(<DashboardSidebar />);
    await openAccountMenu();

    fireEvent.click(accountToggle());
    await settle();

    await advance(399);
    expect(accountMenu().querySelector('a[href="/settings/billing"]')).toBeInTheDocument();
    expect(accountMenu()).toHaveAttribute('inert');

    await advance(1);
    expect(queryAccountMenu()).toBeNull();
  });

  it('animates closed again after being reopened', async () => {
    render(<DashboardSidebar />);
    await openAccountMenu();

    fireEvent.click(accountToggle());
    await advance(150);
    expect(queryAccountMenu()).toBeNull();

    await openAccountMenu();
    fireEvent.click(accountToggle());
    await settle();
    expect(accountMenu()).toHaveClass('is-closing');

    await advance(150);
    expect(queryAccountMenu()).toBeNull();
  });

  it('signs out and then routes to the login page', async () => {
    const order: string[] = [];
    auth.logout.mockImplementation(async () => {
      order.push('logout');
    });
    router.push.mockImplementation(() => {
      order.push('push');
    });
    render(<DashboardSidebar />);
    const menu = await openAccountMenu();

    fireEvent.click(within(menu).getByRole('button', { name: /log out/i }));
    await settle();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/login');
    expect(order).toEqual(['logout', 'push']);
  });

  it('shows the account image when there is one', () => {
    auth.user = {
      id: 'me',
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      image: 'https://x/a.png',
    };
    render(<DashboardSidebar />);

    expect(screen.getAllByRole('img', { name: 'Ada Lovelace' })).toHaveLength(2);
    expect(screen.getByText("Ada Lovelace's Workspace")).toBeInTheDocument();
  });

  it('falls back to generated alt text for an image-only account', () => {
    auth.user = { id: 'me', email: 'ada@example.com', name: null, image: 'https://x/a.png' };
    render(<DashboardSidebar />);

    expect(screen.getByAltText('Workspace')).toBeInTheDocument();
    expect(screen.getByAltText('ada@example.com')).toBeInTheDocument();
    expect(screen.getByText('Your workspace')).toBeInTheDocument();
  });

  it('falls back to the email initial when there is no name or image', () => {
    auth.user = { id: 'me', email: 'ada@example.com', name: null, image: null };
    render(<DashboardSidebar />);

    expect(screen.getByAltText('Workspace icon')).toBeInTheDocument();
    expect(screen.getByText('a')).toBeInTheDocument();
    expect(screen.getByText('Your workspace')).toBeInTheDocument();
  });

  it('falls back to a neutral initial with no name and no email', () => {
    auth.user = { id: 'me', email: '', name: null, image: null };
    render(<DashboardSidebar />);

    expect(screen.getByText('U')).toBeInTheDocument();
    expect(screen.getByText('User')).toBeInTheDocument();
  });
});

it('lets a workspace user switch between light and dark themes', async () => {
  theme.resolvedTheme = 'light';
  const { rerender } = render(<DashboardSidebar />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
  expect(theme.setTheme).toHaveBeenCalledWith('dark');
  theme.resolvedTheme = 'dark';
  rerender(<DashboardSidebar />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
  expect(theme.setTheme).toHaveBeenCalledWith('light');
});
