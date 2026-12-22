'use client';

import { Moon, Sun } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';

export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="size-11 shrink-0 rounded-lg" />;
  }

  const isDark = resolvedTheme === 'dark';

  const toggleTheme = () => {
    if (isDark) {
      setTheme('light');
    } else {
      setTheme('dark');
    }
  };

  return (
    <button
      type="button"
      onClick={toggleTheme}
      className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
    >
      <div aria-hidden="true" className="t-icon-swap" data-state={isDark ? 'b' : 'a'}>
        <span className="t-icon" data-icon="a">
          <Sun className="h-4 w-4" />
        </span>
        <span className="t-icon" data-icon="b">
          <Moon className="h-4 w-4" />
        </span>
      </div>
    </button>
  );
}
