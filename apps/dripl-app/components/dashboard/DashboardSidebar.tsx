'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bookmark,
  FolderOpen,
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

const navItems = [
  { label: 'All Files', icon: Bookmark, href: '/dashboard' },
  { label: 'Collections', icon: FolderOpen, href: '/dashboard/folders' },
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
      // Keep previous count on transient failures.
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
    <aside className="relative z-10 flex shrink-0 items-center border-b border-[#E4E0D9] bg-[#F0EDE6] md:h-full md:w-60 md:flex-col md:items-stretch md:border-r md:border-b-0">
      {/* Workspace header */}
      <div className="hidden px-4 pt-4 pb-3 md:block">
        <div className="flex items-center gap-3 p-2 mb-3 bg-[#FAFAF7] border border-[#E4E0D9] rounded-xl shadow-sm">
          <div className="relative h-8 w-8 rounded-lg overflow-hidden bg-white border border-[#E4E0D9] flex items-center justify-center">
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
                // Pre-optimized local asset; avoids a /_next/image round-trip for
                // the sidebar icon. `fill` needs no width/height here.
                unoptimized
                className="object-contain p-1"
              />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-[#1A1917] truncate">
              {user?.name ? `${user.name}'s Workspace` : 'Your workspace'}
            </p>
            <p className="text-[12px] text-[#6B6860]">Workspace</p>
          </div>
        </div>

        {/* New canvas button */}
        <button
          onClick={() => router.push('/canvas')}
          className="w-full flex items-center justify-center gap-1.5 rounded-lg border border-[#E4E0D9] bg-[#FAFAF7] px-3 py-2 text-[13px] font-medium text-[#1A1917] transition-colors hover:bg-[#E8E5DE] shadow-sm"
        >
          <div className="flex items-center justify-center h-4 w-4 bg-[#9B9890]/20 rounded-sm">
            <Plus className="h-3 w-3 text-[#6B6860]" />
          </div>
          Open local canvas
        </button>

        <div className="mt-3 rounded-lg border border-[#E4E0D9] bg-[#FAFAF7] px-3 py-2 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-[12px] font-medium text-[#1A1917]">Free plan usage</p>
            <span className="text-[11px] text-[#6B6860]">
              {usageLoading ? '...' : `${usedCanvases}/${FREE_PLAN_LIMIT}`}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full rounded-full bg-[#E8E5DE]">
            <div
              className="h-full rounded-full bg-[#E8462A] t-metric"
              style={{ width: `${usagePercent}%` }}
            />
          </div>
          <p className="mt-1 text-[11px] text-[#6B6860]">
            Need more? Delete one canvas or upgrade.
          </p>
        </div>
      </div>

      {/* Navigation */}
      <div className="min-w-0 flex-1 p-2 md:mt-2 md:px-3">
        <nav aria-label="Dashboard" className="flex flex-wrap gap-1 md:flex-col">
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-10 items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors md:gap-2.5 md:px-3 ${
                  isActive
                    ? 'bg-[#E4E0D9] text-[#1A1917]'
                    : 'text-[#6B6860] hover:bg-[#E8E5DE] hover:text-[#1A1917]'
                }`}
              >
                <Icon
                  className={`h-4.5 w-4.5 ${isActive ? 'text-[#1A1917]' : 'text-[#6B6860]'}`}
                  aria-hidden="true"
                />
                <span className="flex-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* User Card */}
      {user && (
        <div className="shrink-0 p-2 md:mt-auto md:px-3 md:pb-4">
          <div
            className={`p-1.5 flex flex-col gap-1 rounded-xl border border-[#E4E0D9] bg-[#FAFAF7] shadow-sm t-theme`}
          >
            {/* Expanded Menu */}
            {(userMenuOpen || closing) && (
              <div
                className={`t-dropdown absolute top-full right-2 w-52 space-y-0.5 rounded-lg border border-[#E4E0D9] bg-[#FAFAF7] px-1.5 pt-1.5 pb-1 shadow-sm md:static md:w-auto md:border-0 md:shadow-none ${userMenuOpen ? 'is-open' : closing ? 'is-closing' : ''}`}
                data-origin="bottom-center"
              >
                <Link
                  href="/settings/profile"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-[#6B6860] hover:bg-[#E8E5DE] transition-colors"
                >
                  <User2 className="w-4 h-4" />
                  Account
                </Link>
                <Link
                  href="/settings/billing"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-[#6B6860] hover:bg-[#E8E5DE] transition-colors"
                >
                  <CreditCard className="w-4 h-4" />
                  Billing
                </Link>
                <Link
                  href="/settings/notifications"
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-[#6B6860] hover:bg-[#E8E5DE] transition-colors"
                >
                  <Bell className="w-4 h-4" />
                  Notifications
                </Link>
                <div className="my-1.5 mx-2 border-t border-[#E4E0D9]"></div>
                <button
                  onClick={handleLogout}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium text-[#E8462A] hover:bg-[#FAE8E5] transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  Log out
                </button>
                <div className="my-1.5 mx-2 border-t border-[#E4E0D9]"></div>
              </div>
            )}

            {/* Toggle Button */}
            <button
              type="button"
              aria-label="Account menu"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen(!userMenuOpen)}
              className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-[#E8E5DE] transition-colors text-left"
            >
              <div className="h-8 w-8 rounded-lg bg-white border border-[#E4E0D9] flex items-center justify-center overflow-hidden">
                {user.image ? (
                  <Image
                    src={user.image}
                    alt={user.name || user.email || 'User'}
                    width={32}
                    height={32}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-[12px] font-medium text-[#6B6860] uppercase">
                    {user.name?.[0] || user.email?.[0] || 'U'}
                  </span>
                )}
              </div>
              <div className="hidden min-w-0 flex-1 md:block">
                <p className="text-[13px] font-semibold text-[#1A1917] truncate">
                  {user?.name || 'User'}
                </p>
                <p className="text-[12px] text-[#6B6860] truncate">{user?.email}</p>
              </div>
              <ChevronsUpDown className="mx-1 hidden h-3.5 w-3.5 text-[#6B6860] md:block" />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
