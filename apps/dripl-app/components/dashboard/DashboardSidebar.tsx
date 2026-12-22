'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bookmark,
  FolderOpen,
  Share2,
  CreditCard,
  Bell,
  LogOut,
  Plus,
  ChevronsUpDown,
  LayoutTemplate,
  Shapes,
  User2,
  Users,
} from 'lucide-react';
import { useAuth } from '@/app/context/AuthContext';
import Image from 'next/image';
import { apiClient } from '@/lib/api';
import { ThemeToggle } from '@/components/ThemeToggle';

const navItems = [
  { label: 'All Files', icon: Bookmark, href: '/dashboard' },
  { label: 'Collections', icon: FolderOpen, href: '/dashboard/collections' },
  { label: 'Shared with me', icon: Share2, href: '/dashboard/folders' },
  { label: 'Rooms', icon: Users, href: '/teams' },
  { label: 'Templates', icon: LayoutTemplate, href: '/templates' },
  { label: 'Shape library', icon: Shapes, href: '/library' },
];

export function DashboardSidebar() {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const router = useRouter();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [usedCanvases, setUsedCanvases] = useState(0);
  const [usageLoading, setUsageLoading] = useState(false);
  const [closing, setClosing] = useState(false);
  const prevOpen = useRef(userMenuOpen);
  const accountRef = useRef<HTMLDivElement>(null);
  const accountToggleRef = useRef<HTMLButtonElement>(null);
  const FREE_PLAN_LIMIT = 3;

  useEffect(() => {
    if (!userMenuOpen && prevOpen.current) {
      prevOpen.current = false;
      setClosing(true);
    } else if (userMenuOpen) {
      setClosing(false);
      prevOpen.current = true;
    }
  }, [userMenuOpen]);

  useEffect(() => {
    if (!closing) return;
    const ms =
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--dropdown-close-dur')
      ) || 150;
    const timer = setTimeout(() => setClosing(false), ms);
    return () => clearTimeout(timer);
  }, [closing]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountRef.current?.contains(event.target)) {
        setUserMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setUserMenuOpen(false);
        accountToggleRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [userMenuOpen]);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const loadPlanUsage = useCallback(async () => {
    if (!user) {
      setUsedCanvases(0);
      return;
    }
    setUsageLoading(true);
    try {
      const response = await apiClient.listFiles({ page: 1, limit: 1 });
      setUsedCanvases(response.total);
    } catch {
      /* keep usage unknown */
    } finally {
      setUsageLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadPlanUsage();
    const handleFocus = () => {
      void loadPlanUsage();
    };
    const handleFilesChanged = () => {
      void loadPlanUsage();
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('dripl:files-changed', handleFilesChanged as EventListener);
    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('dripl:files-changed', handleFilesChanged as EventListener);
    };
  }, [loadPlanUsage, pathname, user?.id]);

  const usagePercent = Math.min(100, Math.round((usedCanvases / FREE_PLAN_LIMIT) * 100));

  return (
    <aside className="relative z-20 flex shrink-0 items-center border-b border-border bg-background md:h-full md:w-60 md:flex-col md:items-stretch md:border-r md:border-b-0">
      <div className="hidden px-4 pt-4 pb-3 md:block">
        <div className="flex items-center gap-3 p-2 mb-3 bg-card border border-border rounded-xl shadow-sm">
          <div className="relative h-8 w-8 rounded-lg overflow-hidden bg-card border border-border flex items-center justify-center">
            {user?.image ? (
              <Image
                src={user.image}
                alt={user.name || 'Workspace'}
                width={32}
                height={32}
                className="h-full w-full object-cover"
              />
            ) : (
              <Image
                src="/maple.webp"
                alt="Workspace icon"
                fill
                sizes="32px"
                unoptimized
                className="object-contain p-1"
              />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-foreground truncate">
              {user?.name ? `${user.name}'s Workspace` : 'Your workspace'}
            </p>
            <p className="text-[12px] text-muted-foreground">Workspace</p>
          </div>
        </div>

        <button
          onClick={() => router.push('/canvas')}
          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary shadow-sm"
        >
          <div className="flex items-center justify-center h-4 w-4 bg-[#9B9890]/20 rounded-sm">
            <Plus className="h-3 w-3 text-muted-foreground" />
          </div>
          Open local canvas
        </button>

        <div className="mt-3 rounded-lg border border-border bg-card px-3 py-2 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-medium text-foreground">Free plan usage</p>
            <span className="text-[11px] text-muted-foreground">
              {usageLoading ? '...' : `${usedCanvases}/${FREE_PLAN_LIMIT}`}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-action t-metric"
              style={{ width: `${usagePercent}%` }}
            />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Need more? Delete one canvas or upgrade.
          </p>
        </div>
      </div>

      <div className="min-w-0 flex-1 overflow-x-auto p-2 md:mt-2 md:overflow-visible md:px-3">
        <nav aria-label="Dashboard" className="flex w-max gap-1 md:w-full md:flex-col">
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors md:gap-2.5 md:px-3 ${
                  isActive
                    ? 'bg-accent text-tool-active-text'
                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                }`}
              >
                <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="shrink-0 md:flex md:items-center md:justify-between md:border-t md:border-border md:px-3 md:py-2">
        <span className="hidden pl-2 text-xs font-medium text-muted-foreground md:block">
          Appearance
        </span>
        <ThemeToggle />
      </div>

      {user && (
        <div ref={accountRef} className="shrink-0 p-2 md:mt-auto md:px-3 md:pb-4">
          <div
            className={`p-1.5 flex flex-col gap-1 rounded-xl border border-border bg-card shadow-sm t-theme`}
          >
            {(userMenuOpen || closing) && (
              <div
                className={`t-dropdown absolute top-full right-2 w-52 space-y-0.5 rounded-lg border border-border bg-card px-1.5 pt-1.5 pb-1 shadow-sm md:static md:w-auto md:border-0 md:shadow-none ${userMenuOpen ? 'is-open' : closing ? 'is-closing' : ''}`}
                id="workspace-account-menu"
                inert={!userMenuOpen}
                aria-hidden={!userMenuOpen}
                data-origin="bottom-center"
              >
                <Link
                  href="/settings/profile"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-muted-foreground hover:bg-secondary transition-colors"
                >
                  <User2 className="w-4 h-4" />
                  Account
                </Link>
                <Link
                  href="/settings/billing"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-muted-foreground hover:bg-secondary transition-colors"
                >
                  <CreditCard className="w-4 h-4" />
                  Billing
                </Link>
                <Link
                  href="/settings/notifications"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-muted-foreground hover:bg-secondary transition-colors"
                >
                  <Bell className="w-4 h-4" />
                  Notifications
                </Link>
                <div className="my-1.5 mx-2 border-t border-border"></div>
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-tool-active-text hover:bg-accent transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Log out
                </button>
                <div className="my-1.5 mx-2 border-t border-border"></div>
              </div>
            )}

            <button
              type="button"
              ref={accountToggleRef}
              aria-label="Account menu"
              aria-expanded={userMenuOpen}
              aria-controls="workspace-account-menu"
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-secondary transition-colors text-left"
            >
              <div className="h-8 w-8 rounded-lg bg-card border border-border flex items-center justify-center overflow-hidden">
                {user.image ? (
                  <Image
                    src={user.image}
                    alt={user.name || user.email || 'User'}
                    width={32}
                    height={32}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-[12px] font-medium text-muted-foreground uppercase">
                    {user.name?.[0] || user.email?.[0] || 'U'}
                  </span>
                )}
              </div>
              <div className="hidden min-w-0 flex-1 md:block">
                <p className="text-[13px] font-semibold text-foreground truncate">
                  {user?.name || 'User'}
                </p>
                <p className="text-[12px] text-muted-foreground truncate">{user?.email}</p>
              </div>
              <ChevronsUpDown className="mx-1 hidden h-3.5 w-3.5 text-muted-foreground md:block" />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
