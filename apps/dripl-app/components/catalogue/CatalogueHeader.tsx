import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export function CatalogueHeader({
  title,
  description,
  navigation,
}: {
  title: string;
  description: string;
  navigation: { href: '/library' | '/templates'; label: string };
}) {
  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
        <nav
          aria-label="Canvas resources"
          className="flex flex-wrap items-center justify-between gap-4"
        >
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" size={16} />
            Dashboard
          </Link>
          <Link
            href={navigation.href}
            className="text-sm font-medium underline-offset-4 hover:underline"
          >
            {navigation.label}
          </Link>
        </nav>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </header>
  );
}
