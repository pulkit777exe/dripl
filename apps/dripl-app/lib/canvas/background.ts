import { applyDarkModeFilter } from '@dripl/element/theme';

export const THEME_DEFAULT_BACKGROUNDS = {
  light: '#F0EDE6',
  dark: '#1C1A17',
} as const;

export type DisplayTheme = 'light' | 'dark';

export function resolveDisplayTheme(theme: string | undefined): DisplayTheme {
  if (theme === 'light' || theme === 'dark') return theme;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function resolveCanvasBackground(
  canvasBackground: string | null | undefined,
  theme: DisplayTheme
): string {
  if (!canvasBackground) return THEME_DEFAULT_BACKGROUNDS[theme];
  return applyDarkModeFilter(canvasBackground, theme) ?? canvasBackground;
}
