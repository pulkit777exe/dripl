import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const themeState = vi.hoisted(() => ({
  theme: undefined as string | undefined,
  resolvedTheme: undefined as string | undefined,
  setTheme: vi.fn(),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: themeState.theme,
    resolvedTheme: themeState.resolvedTheme,
    setTheme: themeState.setTheme,
  }),
}));

import { useCanvasStore } from '@/lib/store';
import { useTheme } from '@/hooks/useTheme';

type ChangeListener = () => void;

function stubSystemTheme(initial: 'light' | 'dark') {
  const state = {
    system: initial,
    listeners: new Set<ChangeListener>(),
    added: 0,
    removed: 0,
  };

  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      media: query,
      get matches() {
        return state.system === 'dark';
      },
      addEventListener: (_type: string, listener: ChangeListener) => {
        state.listeners.add(listener);
        state.added += 1;
      },
      removeEventListener: (_type: string, listener: ChangeListener) => {
        state.listeners.delete(listener);
        state.removed += 1;
      },
      onchange: null,
      dispatchEvent: () => true,
    }))
  );

  return {
    state,
    flip(next: 'light' | 'dark') {
      state.system = next;
      act(() => {
        for (const listener of [...state.listeners]) listener();
      });
    },
  };
}

function setSearch(search: string) {
  window.history.replaceState({}, '', search === '' ? '/' : `/${search}`);
}

beforeEach(() => {
  themeState.theme = undefined;
  themeState.resolvedTheme = undefined;
  themeState.setTheme.mockClear();
  useCanvasStore.setState({ theme: 'light' });
  setSearch('');
});

afterEach(() => {
  vi.unstubAllGlobals();
  setSearch('');
});

describe('preference beats system', () => {
  it('shows dark when dark was chosen and the system says light', () => {
    themeState.theme = 'dark';
    themeState.resolvedTheme = 'dark';
    const system = stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
    expect(result.current.isDark).toBe(true);
    expect(result.current.isLight).toBe(false);
    expect(result.current.isSystem).toBe(false);
    expect(system.state.added).toBe(0);
  });

  it('shows light when light was chosen and the system says dark', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    stubSystemTheme('dark');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('light');
    expect(result.current.isLight).toBe(true);
  });

  it('answers with the stored preference while the resolved theme is unknown', () => {
    themeState.theme = 'dark';
    themeState.resolvedTheme = undefined;
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
    expect(result.current.isDark).toBe(true);
  });

  it('answers with the stored light preference even when the system is dark', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = undefined;
    stubSystemTheme('dark');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('light');
  });

  it('follows the system preference while nothing is stored', () => {
    const system = stubSystemTheme('dark');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
    expect(system.state.added).toBe(0);
  });

  it('falls back to light where the browser cannot report a system preference', () => {
    themeState.theme = undefined;
    themeState.resolvedTheme = undefined;
    vi.stubGlobal('matchMedia', undefined);

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('light');
    expect(result.current.isLight).toBe(true);
  });

  it('does not throw on mount when a system preference meets no matchMedia', () => {
    themeState.theme = 'system';
    themeState.resolvedTheme = 'system';
    vi.stubGlobal('matchMedia', undefined);

    let effective: string | undefined;
    expect(() => {
      renderHook(() => {
        effective = useTheme().effectiveTheme;
        return null;
      });
    }).not.toThrow();

    expect(effective).toBe('light');
  });

  it('trusts the resolved theme for a system preference', () => {
    themeState.theme = 'system';
    themeState.resolvedTheme = 'dark';
    const system = stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
    expect(result.current.isSystem).toBe(true);
    expect(system.state.added).toBe(1);
  });

  it('falls back to light when the stored value is not a theme', () => {
    themeState.theme = 'neon';
    themeState.resolvedTheme = undefined;
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('light');
    expect(result.current.isLight).toBe(true);
  });
});

describe('system change listener', () => {
  it('reacts to the system flipping while the preference is system', () => {
    themeState.theme = 'system';
    themeState.resolvedTheme = undefined;
    const system = stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());
    expect(result.current.effectiveTheme).toBe('light');

    system.flip('dark');
    expect(result.current.effectiveTheme).toBe('dark');

    system.flip('light');
    expect(result.current.effectiveTheme).toBe('light');
  });

  it('attaches no listener once a preference has been chosen', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    const system = stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());
    system.flip('dark');

    expect(system.state.added).toBe(0);
    expect(result.current.effectiveTheme).toBe('light');
  });

  it('removes the listener on unmount', () => {
    themeState.theme = 'system';
    themeState.resolvedTheme = undefined;
    const system = stubSystemTheme('light');

    const { unmount } = renderHook(() => useTheme());
    expect(system.state.listeners.size).toBe(1);

    unmount();

    expect(system.state.listeners.size).toBe(0);
    expect(system.state.removed).toBe(1);
  });

  it('drops the listener when the preference stops being system', () => {
    themeState.theme = 'system';
    themeState.resolvedTheme = undefined;
    const system = stubSystemTheme('light');

    const { rerender, result } = renderHook(() => useTheme());
    expect(system.state.listeners.size).toBe(1);

    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    rerender();

    expect(system.state.listeners.size).toBe(0);

    system.flip('dark');
    expect(result.current.effectiveTheme).toBe('light');
  });
});

describe('theme from the URL', () => {
  it('honours an explicit theme parameter over everything else', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    setSearch('?theme=dark');
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
  });

  it('ignores a theme parameter that is not a theme', () => {
    themeState.theme = 'dark';
    themeState.resolvedTheme = 'dark';
    setSearch('?theme=neon');
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
  });

  it('reads the parameter on its own, with nothing stored', () => {
    setSearch('?theme=dark');
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());

    expect(result.current.effectiveTheme).toBe('dark');
  });

  it('publishes the parameter theme to the canvas store, not just the hook', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    setSearch('?theme=dark');
    stubSystemTheme('light');

    renderHook(() => useTheme());

    expect(useCanvasStore.getState().theme).toBe('dark');
  });
});

describe('store and next-themes wiring', () => {
  it('publishes the stored theme to the canvas store', () => {
    themeState.theme = 'dark';
    themeState.resolvedTheme = 'dark';
    stubSystemTheme('light');

    renderHook(() => useTheme());

    expect(useCanvasStore.getState().theme).toBe('dark');
  });

  it('publishes nothing while no theme is stored', () => {
    useCanvasStore.setState({ theme: 'dark' });
    stubSystemTheme('light');

    renderHook(() => useTheme());

    expect(useCanvasStore.getState().theme).toBe('dark');
  });

  it('hands an explicit choice to next-themes', () => {
    themeState.theme = 'light';
    themeState.resolvedTheme = 'light';
    stubSystemTheme('light');

    const { result } = renderHook(() => useTheme());
    act(() => {
      result.current.setTheme('system');
    });

    expect(themeState.setTheme).toHaveBeenCalledWith('system');
  });
});
