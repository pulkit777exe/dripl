'use client';

import { useRef, useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import {
  FolderOpen,
  Save,
  Image,
  Download,
  Users,
  Command,
  Search,
  HelpCircle,
  Trash2,
  Sun,
  Moon,
  Monitor,
  RotateCcw,
  Github,
  Twitter,
  UserPlus,
  Shapes,
} from 'lucide-react';
import { useCanvasStore } from '@/lib/store';
import {
  resolveCanvasBackground,
  resolveDisplayTheme,
  THEME_DEFAULT_BACKGROUNDS,
} from '@/lib/canvas/background';

const BACKGROUND_PRESETS = ['#FFFFFF', '#F0EDE6', '#1C1A17'];

interface MenuProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenCommandPalette?: () => void;
  onResetCanvas?: () => void;
  onExportImage?: () => void;
  onOpenExport?: () => void;
  onLiveCollaboration?: () => void;
  onOpenFile?: () => void;
  onSaveToFile?: () => void;
  onFindOnCanvas?: () => void;
  onOpenHelp?: () => void;
  activeLanguage?: string;
  onLanguageChange?: (languageCode: string) => void;
}

type MenuItem =
  | {
      divider?: false;
      icon: React.ComponentType<{ size?: number; className?: string }>;
      label: string;
      shortcut?: string;
      onClick?: () => void;
      danger?: boolean;
    }
  | { divider: true };

function useIsMounted() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

export function Menu({
  isOpen,
  onClose,
  onOpenCommandPalette,
  onResetCanvas,
  onExportImage,
  onOpenExport,
  onLiveCollaboration,
  onOpenFile,
  onSaveToFile,
  onFindOnCanvas,
  onOpenHelp,
  activeLanguage = 'en',
  onLanguageChange,
}: MenuProps) {
  const { theme, setTheme, resolvedTheme } = useTheme();
  const menuRef = useRef<HTMLDivElement>(null);
  const mounted = useIsMounted();
  const canvasBackground = useCanvasStore(s => s.canvasBackground);
  const setCanvasBackground = useCanvasStore(s => s.setCanvasBackground);
  const displayTheme = resolveDisplayTheme(resolvedTheme ?? theme);
  const themeDefaultBackground = THEME_DEFAULT_BACKGROUNDS[displayTheme];
  const [closing, setClosing] = useState(false);
  const prevOpen = useRef(isOpen);

  useEffect(() => {
    if (!isOpen && prevOpen.current) {
      prevOpen.current = false;
      setClosing(true);
    } else if (isOpen) {
      setClosing(false);
      prevOpen.current = true;
    }
  }, [isOpen]);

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
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onClose]);

  const menuItems: MenuItem[] = [
    {
      icon: FolderOpen,
      label: 'Open',
      shortcut: 'Ctrl+O',
      onClick: onOpenFile,
    },
    { icon: Save, label: 'Save to…', onClick: onSaveToFile },
    {
      icon: Image,
      label: 'Export image…',
      shortcut: 'Ctrl+Shift+E',
      onClick: onExportImage,
    },
    ...(onOpenExport ? [{ icon: Download, label: 'Export options…', onClick: onOpenExport }] : []),
    {
      icon: Users,
      label: 'Live collaboration…',
      onClick: onLiveCollaboration,
    },
    { divider: true },
    {
      icon: Command,
      label: 'Command palette',
      shortcut: 'Ctrl+/',
      onClick: onOpenCommandPalette,
    },
    {
      icon: Search,
      label: 'Find on canvas',
      shortcut: 'Ctrl+F',
      onClick: onFindOnCanvas,
    },
    { divider: true },
    { icon: HelpCircle, label: 'Help', shortcut: '?', onClick: onOpenHelp },
    {
      icon: Trash2,
      label: 'Reset the canvas',
      onClick: onResetCanvas,
      danger: true,
    },
  ];

  const externalLinks = [
    { icon: Shapes, label: 'Shape library', href: '/library', opensNewTab: true, onClick: onClose },
    { icon: Github, label: 'GitHub', href: 'https://github.com' },
    { icon: Twitter, label: 'Follow us', href: 'https://twitter.com' },
    { icon: UserPlus, label: 'Sign up', href: '/signup' },
  ];

  const languageOptions = [
    { code: 'en', label: 'English' },
    { code: 'es', label: 'Spanish' },
    { code: 'fr', label: 'French' },
    { code: 'de', label: 'German' },
    { code: 'pt', label: 'Portuguese' },
    { code: 'it', label: 'Italian' },
    { code: 'hi', label: 'Hindi' },
    { code: 'ja', label: 'Japanese' },
    { code: 'ko', label: 'Korean' },
    { code: 'zh', label: 'Chinese' },
    { code: 'ar', label: 'Arabic' },
    { code: 'ru', label: 'Russian' },
  ];

  return (
    <div
      ref={menuRef}
      className={`t-dropdown absolute top-14 left-4 z-200 rounded-xl shadow-2xl w-64 max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain py-2 pointer-events-auto ${isOpen ? 'is-open' : closing ? 'is-closing' : ''}`}
      style={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
      data-origin="top-left"
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
    >
      {menuItems.map((item, index) =>
        item.divider ? (
          <div
            key={`div-${index}`}
            className="h-px my-1.5 mx-2"
            style={{ backgroundColor: 'var(--color-panel-divider)' }}
          />
        ) : (
          <button
            key={item.label}
            onClick={() => {
              item.onClick?.();
              if (!item.onClick) onClose();
            }}
            className="w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors duration-100"
            style={{
              color: item.danger ? 'var(--color-destructive)' : 'var(--color-foreground)',
            }}
            onMouseEnter={e => {
              (e.currentTarget as HTMLButtonElement).style.backgroundColor =
                'var(--color-panel-menu-active)';
            }}
            onMouseLeave={e => {
              (e.currentTarget as HTMLButtonElement).style.backgroundColor = 'transparent';
            }}
          >
            <span
              style={{
                color: item.danger ? 'var(--color-destructive)' : 'var(--color-muted-foreground)',
                flexShrink: 0,
                display: 'flex',
              }}
            >
              <item.icon size={15} />
            </span>
            <span className="flex-1 text-left">{item.label}</span>
            {item.shortcut && (
              <span
                className="text-xs tabular-nums"
                style={{ color: 'var(--color-muted-foreground)' }}
              >
                {item.shortcut}
              </span>
            )}
          </button>
        )
      )}

      <div className="h-px my-1.5 mx-2" style={{ backgroundColor: 'var(--color-panel-divider)' }} />

      {externalLinks.map(link => (
        <a
          key={link.label}
          href={link.href}
          target={link.opensNewTab || link.href.startsWith('http') ? '_blank' : undefined}
          aria-label={link.opensNewTab ? `${link.label} (opens in a new tab)` : undefined}
          onClick={link.onClick}
          rel="noopener noreferrer"
          className="w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors duration-100 cursor-pointer"
          style={{ color: 'var(--color-foreground)' }}
          onMouseEnter={e => {
            (e.currentTarget as HTMLAnchorElement).style.backgroundColor =
              'var(--color-panel-menu-active)';
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLAnchorElement).style.backgroundColor = 'transparent';
          }}
        >
          <span
            style={{
              color: 'var(--color-muted-foreground)',
              flexShrink: 0,
              display: 'flex',
            }}
          >
            <link.icon size={15} />
          </span>
          <span>{link.label}</span>
        </a>
      ))}

      <div className="h-px my-1.5 mx-2" style={{ backgroundColor: 'var(--color-panel-divider)' }} />

      <div className="px-4 py-2">
        <div className="flex items-center justify-between">
          <span className="text-sm" style={{ color: 'var(--color-foreground)' }}>
            Theme
          </span>
          <div
            className="flex gap-0.5 p-0.5 rounded-lg"
            style={{ backgroundColor: 'var(--color-panel-btn-bg)' }}
          >
            {(['light', 'dark', 'system'] as const).map(t => {
              const isSelected = mounted && theme === t;
              const Icon = t === 'light' ? Sun : t === 'dark' ? Moon : Monitor;
              return (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className="p-1.5 rounded-md t-theme duration-150"
                  style={
                    isSelected
                      ? {
                          backgroundColor: 'var(--color-primary)',
                          color: 'var(--color-primary-foreground)',
                        }
                      : {
                          color: 'var(--color-muted-foreground)',
                        }
                  }
                  title={t.charAt(0).toUpperCase() + t.slice(1)}
                  aria-label={`${t} theme`}
                >
                  <Icon size={13} />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="px-4 py-2">
        <div className="flex items-center justify-between">
          <span className="text-sm" style={{ color: 'var(--color-foreground)' }}>
            Background
          </span>
          <div className="flex items-center gap-1.5">
            {BACKGROUND_PRESETS.map(preset => {
              const isSelected =
                canvasBackground !== null &&
                canvasBackground.toLowerCase() === preset.toLowerCase();
              return (
                <button
                  key={preset}
                  onClick={() => setCanvasBackground(preset)}
                  className="w-6 h-6 rounded-full border t-theme duration-150"
                  style={{
                    backgroundColor: resolveCanvasBackground(preset, displayTheme),
                    borderColor: 'var(--color-panel-border)',
                    outline: isSelected ? '2px solid var(--color-primary)' : 'none',
                    outlineOffset: 1,
                  }}
                  title={preset}
                  aria-label={`Canvas background ${preset}`}
                  aria-pressed={isSelected}
                />
              );
            })}
            <input
              type="color"
              value={canvasBackground ?? themeDefaultBackground}
              onChange={event => setCanvasBackground(event.target.value)}
              className="w-6 h-6 rounded-full cursor-pointer bg-transparent p-0 border"
              style={{ borderColor: 'var(--color-panel-border)' }}
              title="Custom canvas background"
              aria-label="Custom canvas background"
            />
            {canvasBackground !== null && (
              <button
                onClick={() => setCanvasBackground(null)}
                className="p-1 rounded-md t-theme duration-150"
                style={{ color: 'var(--color-muted-foreground)' }}
                title="Reset to theme default"
                aria-label="Reset canvas background to theme default"
              >
                <RotateCcw size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="px-4 py-1.5">
        <div className="flex items-center justify-between">
          <span className="text-sm" style={{ color: 'var(--color-foreground)' }}>
            Language
          </span>
          <select
            className="rounded-md px-2 py-1 text-xs focus:outline-none focus:ring-2"
            style={{
              backgroundColor: 'var(--color-panel-btn-bg)',
              border: '1px solid var(--color-panel-border)',
              color: 'var(--color-foreground)',
            }}
            value={activeLanguage}
            onChange={event => onLanguageChange?.(event.target.value)}
          >
            {languageOptions.map(language => (
              <option key={language.code} value={language.code}>
                {language.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
}
