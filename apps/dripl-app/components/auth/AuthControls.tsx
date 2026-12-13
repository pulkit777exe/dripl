'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

export const authFieldClassName =
  'h-12 w-full rounded-xl border border-(--color-border) bg-(--color-background) px-3.5 text-base text-(--color-foreground) outline-none placeholder:text-(--color-muted-foreground) focus:border-(--color-ring) focus:ring-2 focus:ring-(--color-ring)/25 sm:text-sm';

export const authLabelClassName = 'mb-1.5 block text-sm font-medium text-(--color-foreground)';

export const authSubmitClassName =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#B93B25] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#9F301E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring) disabled:cursor-not-allowed disabled:opacity-60';

export function GoogleAuthLink({ href }: { href: string }) {
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    const reset = () => setOpening(false);
    window.addEventListener('pageshow', reset);
    return () => window.removeEventListener('pageshow', reset);
  }, []);

  return (
    <>
      <a
        href={href}
        aria-disabled={opening || undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          if (opening) event.preventDefault();
          else setOpening(true);
        }}
        className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-(--color-border) bg-(--color-card) px-4 text-sm font-semibold text-(--color-foreground) transition-colors hover:bg-(--color-secondary) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring)"
      >
        {opening ? (
          <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <svg className="size-5" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
        )}
        <span aria-live="polite">{opening ? 'Opening Google…' : 'Continue with Google'}</span>
      </a>
      <div className="my-5 flex items-center gap-3 text-xs text-(--color-muted-foreground) before:h-px before:flex-1 before:bg-(--color-border) after:h-px after:flex-1 after:bg-(--color-border)">
        or use email
      </div>
    </>
  );
}
