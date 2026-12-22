'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ChevronLeft,
  User,
  Lock,
  CreditCard,
  LogOut,
  Loader2,
  Check,
  Type,
  Settings,
  Bell,
  Cookie,
} from 'lucide-react';
import Image from 'next/image';
import { useAuth } from '@/app/context/AuthContext';

const OPEN_PREFERENCES_EVENT = 'dripl:open-cookie-preferences';

type SectionId = 'profile' | 'password' | 'font' | 'plan' | 'account' | 'cookies';

const SECTION_NAV: Array<{
  id: SectionId;
  label: string;
  helper: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'profile', label: 'Account', helper: 'Profile and identity', icon: User },
  { id: 'password', label: 'Password', helper: 'Security settings', icon: Lock },
  { id: 'font', label: 'Font', helper: 'Canvas typography', icon: Type },
  { id: 'plan', label: 'Billing', helper: 'Plans and upgrade', icon: CreditCard },
  { id: 'account', label: 'Notifications', helper: 'Email and account', icon: Bell },
  { id: 'cookies', label: 'Cookies', helper: 'Analytics and privacy', icon: Cookie },
];

interface SectionCardProps {
  title: string;
  description: string;
  children: React.ReactNode;
}

function SectionCard({ title, description, children }: SectionCardProps) {
  return (
    <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
      <header className="mb-5">
        <h2 className="font-pixel text-2xl leading-tight text-foreground">{title}</h2>
        <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
      </header>
      {children}
    </section>
  );
}

function ProfileSettings() {
  const { user, updateProfile, refreshUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!success) return;
    const timeout = setTimeout(() => setSuccess(false), 1800);
    return () => clearTimeout(timeout);
  }, [success]);

  const handleSave = async () => {
    setLoading(true);
    setSuccess(false);
    setError('');
    try {
      await updateProfile(name || undefined);
      await refreshUser();
      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SectionCard title="Account" description="Manage how your name appears across Dripl.">
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 rounded-xl overflow-hidden bg-card border border-border flex items-center justify-center flex-shrink-0">
            {user?.image ? (
              <Image
                src={user.image}
                alt={user.name || 'Profile'}
                width={64}
                height={64}
                sizes="64px"
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="text-[22px] font-medium text-muted-foreground uppercase">
                {user?.name?.[0] || user?.email?.[0] || 'U'}
              </span>
            )}
          </div>
          <div>
            <p className="text-[15px] font-medium text-foreground">{user?.name || 'No name set'}</p>
            <p className="text-[13px] text-muted-foreground">{user?.email}</p>
            {user?.image && (
              <p className="text-[11px] text-muted-foreground mt-0.5">From Google account</p>
            )}
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
            What should Dripl call you?
          </label>
          <input
            type="text"
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="Your name"
            className="w-full max-w-md rounded-xl border border-border bg-card px-4 py-2.5 text-[18px] text-foreground focus:outline-none focus:border-ring"
          />
        </div>

        <button
          onClick={handleSave}
          disabled={loading || name === (user?.name || '')}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-[13px] font-medium text-foreground hover:bg-secondary transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading && <Loader2 className="size-4 animate-spin" />}
          {success && <Check className="size-4 text-success" />}
          {success ? 'Saved' : 'Save changes'}
        </button>
      </div>
      {error && <p className="text-[12px] text-error">{error}</p>}
    </SectionCard>
  );
}

function PasswordSettings() {
  const { changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const handleChange = async () => {
    setError('');

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await changePassword(currentPassword, newPassword);
      setSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setSuccess(false), 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SectionCard title="Password" description="Update your password to keep your account secure.">
      <div className="grid gap-4 max-w-lg">
        <div>
          <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
            Current password
          </label>
          <input
            type="password"
            value={currentPassword}
            onChange={event => setCurrentPassword(event.target.value)}
            placeholder="Enter current password"
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-ring"
          />
        </div>

        <div>
          <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
            New password
          </label>
          <input
            type="password"
            value={newPassword}
            onChange={event => setNewPassword(event.target.value)}
            placeholder="Minimum 8 characters"
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-ring"
          />
        </div>

        <div>
          <label className="block text-[12px] font-medium text-muted-foreground mb-1.5">
            Confirm new password
          </label>
          <input
            type="password"
            value={confirmPassword}
            onChange={event => setConfirmPassword(event.target.value)}
            placeholder="Confirm password"
            className="w-full rounded-xl border border-border bg-card px-3 py-2 text-[13px] text-foreground focus:outline-none focus:border-ring"
          />
        </div>

        {error && <p className="text-[12px] text-error">{error}</p>}
        {success && <p className="text-[12px] text-success">Password changed successfully.</p>}

        <button
          onClick={handleChange}
          disabled={loading || !currentPassword || !newPassword || !confirmPassword}
          className="inline-flex w-fit items-center gap-2 rounded-xl bg-action px-4 py-2 text-[13px] font-medium text-white hover:bg-action-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading && <Loader2 className="size-4 animate-spin" />}
          {success && <Check className="size-4" />}
          {success ? 'Changed' : 'Change password'}
        </button>
      </div>
    </SectionCard>
  );
}

const FONT_OPTIONS = [
  {
    id: 'handwritten',
    name: 'Caveat (Handwritten)',
    preview: 'Aa Bb Cc',
    family: 'Caveat, cursive',
  },
  { id: 'sans', name: 'Inter (Clean)', preview: 'Aa Bb Cc', family: 'Inter, sans-serif' },
  { id: 'serif', name: 'Georgia (Classic)', preview: 'Aa Bb Cc', family: 'Georgia, serif' },
  { id: 'mono', name: 'Monospace (Code)', preview: 'Aa Bb Cc', family: 'monospace' },
];

function FontPreferencesSettings() {
  const [selectedFont, setSelectedFont] = useState(
    () =>
      (typeof window !== 'undefined' ? window.localStorage.getItem('dripl_canvas_font') : null) ||
      'handwritten'
  );
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSave = async () => {
    setLoading(true);
    setSuccess(false);
    try {
      localStorage.setItem('dripl_canvas_font', selectedFont);
      setSuccess(true);
      setTimeout(() => setSuccess(false), 1800);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SectionCard title="Font Preferences" description="Pick your default canvas text style.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FONT_OPTIONS.map(font => (
          <button
            key={font.id}
            type="button"
            aria-pressed={selectedFont === font.id}
            onClick={() => setSelectedFont(font.id)}
            className={`rounded-xl border p-3 text-left transition-colors ${
              selectedFont === font.id
                ? 'border-ring bg-accent'
                : 'border-border bg-card hover:border-border'
            }`}
          >
            <p className="text-[14px] font-medium text-foreground">{font.name}</p>
            <p
              className="mt-1 text-[20px] text-muted-foreground"
              style={{ fontFamily: font.family }}
            >
              {font.preview}
            </p>
          </button>
        ))}
      </div>

      <button
        onClick={handleSave}
        disabled={loading}
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-action px-4 py-2 text-[13px] font-medium text-white hover:bg-action-hover transition-colors disabled:opacity-50"
      >
        {loading && <Loader2 className="size-4 animate-spin" />}
        {success && <Check className="size-4" />}
        {success ? 'Saved' : 'Save preferences'}
      </button>
    </SectionCard>
  );
}

function PlanSettings() {
  return (
    <SectionCard title="Billing" description="Manage your current plan and upgrades.">
      <div className="space-y-4">
        <div className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          Free plan
        </div>
        <p className="text-[13px] text-muted-foreground max-w-xl">
          You are currently on the free plan. Upgrade to unlock team workspaces, unlimited canvases,
          and advanced collaboration controls.
        </p>
        <p className="text-[12px] text-muted-foreground">
          Upgrade flow is not available in this build.
        </p>
      </div>
    </SectionCard>
  );
}

function AccountSettings() {
  const router = useRouter();
  const { user, logout } = useAuth();

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <SectionCard title="Notifications" description="Account identity and session controls.">
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-[12px] font-medium text-muted-foreground">Email</p>
          <p className="mt-1 text-[14px] text-foreground">{user?.email ?? 'No email available'}</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-[12px] font-medium text-muted-foreground">Account type</p>
          <p className="mt-1 text-[14px] text-foreground">Email / Google</p>
        </div>

        <button
          onClick={handleLogout}
          className="inline-flex items-center gap-2 rounded-xl border border-[#F0B7A9] bg-accent px-4 py-2 text-[13px] font-medium text-error hover:bg-[#F6D8D2] transition-colors"
        >
          <LogOut className="size-4" />
          Log out
        </button>
      </div>
    </SectionCard>
  );
}

function CookieSettings() {
  return (
    <SectionCard title="Cookies" description="Control the cookies Dripl is allowed to use.">
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground max-w-xl">
          Necessary cookies are always on because the site cannot work without them. Analytics and
          marketing are your call, and changing them takes effect on the categories you switch off.
        </p>

        <button
          onClick={() => window.dispatchEvent(new CustomEvent(OPEN_PREFERENCES_EVENT))}
          className="inline-flex items-center gap-2 rounded-xl bg-action px-4 py-2 text-[13px] font-medium text-white hover:bg-action-hover transition-colors"
        >
          <Cookie className="size-4" />
          Cookie settings
        </button>
      </div>
    </SectionCard>
  );
}

function renderSection(section: SectionId) {
  switch (section) {
    case 'profile':
      return <ProfileSettings />;
    case 'password':
      return <PasswordSettings />;
    case 'font':
      return <FontPreferencesSettings />;
    case 'plan':
      return <PlanSettings />;
    case 'account':
      return <AccountSettings />;
    case 'cookies':
      return <CookieSettings />;
    default:
      return <ProfileSettings />;
  }
}

export default function SettingsPage(): React.ReactNode {
  const router = useRouter();
  const params = useParams<{ section?: string }>();
  const { user, loading, logout } = useAuth();

  const section = useMemo<SectionId>(() => {
    const candidate = params?.section;
    if (candidate === 'profile') return 'profile';
    if (candidate === 'password') return 'password';
    if (candidate === 'font') return 'font';
    if (candidate === 'plan' || candidate === 'billing') return 'plan';
    if (candidate === 'account' || candidate === 'notifications') return 'account';
    if (candidate === 'cookies' || candidate === 'privacy') return 'cookies';
    return 'profile';
  }, [params?.section]);

  const activeNav = SECTION_NAV.find(item => item.id === section) ??
    SECTION_NAV[0] ?? { id: 'profile', label: 'Profile', icon: User };

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <Loader2 className="size-6 animate-spin text-success" />
      </div>
    );
  }

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  return (
    <div className="flex h-dvh bg-background overflow-hidden">
      <aside className="w-[280px] border-r border-border bg-[#EDE9DF] flex flex-col">
        <div className="px-5 pt-5">
          <button
            onClick={() => router.push('/dashboard')}
            className="inline-flex items-center gap-2 text-[14px] font-medium text-success hover:text-[#0A4A3D] transition-colors"
          >
            <ChevronLeft className="size-4" />
            Back to dashboard
          </button>
        </div>

        <div className="px-5 pt-7 pb-5 border-b border-[#D8D2C8]">
          <div className="flex items-center gap-4 mb-4">
            <div className="h-14 w-14 rounded-xl overflow-hidden bg-card border border-border flex items-center justify-center flex-shrink-0">
              {user?.image ? (
                <Image
                  src={user.image}
                  alt={user.name || 'Account'}
                  width={56}
                  height={56}
                  sizes="56px"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-[20px] font-medium text-muted-foreground uppercase">
                  {user?.name?.[0] || user?.email?.[0] || 'U'}
                </span>
              )}
            </div>
            <div>
              <h2 className="font-pixel text-[28px] leading-tight text-foreground">
                {user?.name || 'Account'}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">Settings</p>
            </div>
          </div>
          <p className="text-[15px] text-muted-foreground break-all">
            {user?.email ?? 'No email connected'}
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">Workspace preferences</p>
        </div>

        <nav className="px-3 py-4 space-y-1.5">
          {SECTION_NAV.map(item => {
            const isActive = item.id === section;
            const Icon = item.icon;

            return (
              <button
                key={item.id}
                onClick={() => router.push(`/settings/${item.id}`)}
                className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${
                  isActive
                    ? 'bg-[#DCD5C8] text-foreground'
                    : 'text-muted-foreground hover:bg-[#E6DFD3]'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Icon className="size-4" />
                  <span className="text-[14px] font-medium">{item.label}</span>
                </div>
                <p
                  className={`mt-1 text-[11px] ${isActive ? 'text-[#4A4741]' : 'text-muted-foreground'}`}
                >
                  {item.helper}
                </p>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto px-3 pb-4">
          <button
            onClick={handleLogout}
            className="w-full rounded-xl border border-[#F0B7A9] bg-accent px-3 py-2.5 text-[13px] font-medium text-error hover:bg-[#F6D8D2] transition-colors inline-flex items-center gap-2"
          >
            <LogOut className="size-4" />
            Log out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-8 py-10 sm:px-12">
          <header className="mb-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-[12px] text-muted-foreground">
              <Settings className="size-3.5" />
              {activeNav.label}
            </div>
          </header>

          {renderSection(section)}
        </div>
      </main>
    </div>
  );
}
