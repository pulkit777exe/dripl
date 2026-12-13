'use client';

import { useEffect, useRef } from 'react';
import { ArrowUpRight, PenLine } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';

type AuthShellProps = {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  isError?: boolean;
  onErrorShake?: () => void;
};

export function AuthShell({ title, subtitle, children, isError, onErrorShake }: AuthShellProps) {
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const form = content.current;
    if (!isError || !form) return;
    form.classList.add('is-shaking');
    const timeout = window.setTimeout(() => {
      form.classList.remove('is-shaking');
      onErrorShake?.();
    }, 300);
    return () => {
      window.clearTimeout(timeout);
      form.classList.remove('is-shaking');
    };
  }, [isError, onErrorShake]);

  return (
    <div className="auth-shell mx-auto grid min-h-dvh max-w-[1600px] bg-(--color-background) text-(--color-foreground) lg:grid-cols-[1fr_1fr]">
      <main className="flex min-w-0 flex-col px-5 py-6 sm:px-10 sm:py-9">
        <header className="mx-auto flex w-full max-w-xl items-center justify-between gap-4">
          <Link
            href="/"
            className="inline-flex items-center gap-2.5 rounded-md text-xl font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--color-ring)"
          >
            <span className="grid size-8 place-items-center rounded-lg bg-[#B93B25] text-white">
              <PenLine className="size-4" aria-hidden="true" />
            </span>
            Dripl
          </Link>
          <Link
            href="/canvas"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md text-sm font-medium text-(--color-muted-foreground) hover:text-(--color-foreground) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--color-ring)"
          >
            Open canvas <ArrowUpRight className="size-4" aria-hidden="true" />
          </Link>
        </header>

        <div className="grid flex-1 place-items-center py-9 sm:py-12">
          <section
            className="w-full max-w-md rounded-3xl border border-(--color-border) bg-(--color-card) p-5 shadow-sm sm:p-9"
            aria-labelledby="auth-title"
          >
            <h1
              id="auth-title"
              className="text-[clamp(1.75rem,4vw,2.35rem)] leading-tight font-semibold tracking-[-0.045em]"
            >
              {title}
            </h1>
            <p className="mt-2 mb-7 text-sm leading-relaxed text-(--color-muted-foreground)">
              {subtitle}
            </p>
            <div className={`t-input ${isError ? 'is-error' : ''}`} ref={content}>
              {children}
            </div>
          </section>
        </div>
      </main>

      <aside className="relative m-4 ml-0 hidden min-w-0 overflow-hidden rounded-3xl bg-[#24211e] lg:block">
        <Image
          src="/maple.webp"
          alt=""
          fill
          sizes="50vw"
          unoptimized
          loading="lazy"
          className="object-cover pointer-events-none"
        />
      </aside>
    </div>
  );
}
