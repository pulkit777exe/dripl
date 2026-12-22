import Link from 'next/link';
import Image from 'next/image';
import {
  PenLine,
  MousePointerClick,
  Layout,
  Share2,
  Undo2,
  Download,
  Sparkles,
} from 'lucide-react';
import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { FaqAccordion } from '@/components/landing/FaqAccordion';
import { SignedInRedirect } from '@/components/landing/SignedInRedirect';

const faqs = [
  {
    q: 'Is Dripl free to use?',
    a: 'Yes. The free plan gives you the core canvas workflow. Upgrade only when you need advanced team controls.',
  },
  {
    q: 'What makes Dripl different from other whiteboard tools?',
    a: 'Dripl focuses on speed, sharing, and clean collaboration defaults for small product teams.',
  },
  {
    q: 'Can I collaborate with my team in real-time?',
    a: 'Yes. Invite collaborators with a link and edits sync live with presence indicators.',
  },
  {
    q: 'How do I export my work?',
    a: 'Export as PNG, SVG, or PDF for artifacts outside Dripl, or as .dripl for a scene file you can reopen here.',
  },
];

const features = [
  {
    icon: Layout,
    title: 'Infinite canvas',
    desc: 'Sketch and organize ideas without page limits.',
  },
  {
    icon: MousePointerClick,
    title: 'Real-time cursors',
    desc: 'Track who is editing what, in real time.',
  },
  {
    icon: Share2,
    title: 'One-click sharing',
    desc: 'Share boards with a link instead of attachments.',
  },
  {
    icon: Undo2,
    title: 'Undo / Redo history',
    desc: 'Safe editing with revision history built in.',
  },
  {
    icon: Download,
    title: 'PNG, SVG, PDF & .dripl export',
    desc: 'Export into the format your workflow needs.',
  },
  {
    icon: Sparkles,
    title: 'AI generation',
    desc: 'Start diagrams from prompts, then edit manually.',
  },
];

export default function LandingPage(): React.ReactNode {
  return (
    <main className="min-h-dvh bg-background text-foreground font-sans selection:bg-accent">
      <SignedInRedirect />
      <LandingNavbar />

      <section className="mx-auto max-w-6xl px-5 pt-14 pb-10 sm:px-8 sm:pt-20 sm:pb-16 lg:px-12 lg:pt-24 font-ui">
        <div className="max-w-2xl">
          <h1 className="font-pixel text-[clamp(2.25rem,5.8vw,3.5rem)] leading-[1.12]">
            Save every idea that matters.
            <br />
            <span className="font-handwritten text-tool-active-text text-[clamp(2.5rem,6vw,3.625rem)]">
              Find it again, fast.
            </span>
          </h1>
          <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-muted-foreground">
            Dripl is a collaborative canvas for product teams. Capture ideas, shape direction, and
            share decisions in one place.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/signup"
              className="inline-flex min-h-11 items-center rounded-md bg-action px-5 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-action-hover"
            >
              Start for free
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center rounded-md border border-border bg-transparent px-5 py-2.5 text-[13px] font-medium text-foreground transition-colors hover:bg-secondary"
            >
              Open workspace
            </Link>
          </div>
        </div>

        <div className="mt-10 sm:mt-14 rounded-xl border border-border bg-card overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          <div className="flex items-center gap-2 border-b border-border bg-background px-4 py-2.5">
            <div className="flex gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
              <span className="h-2.5 w-2.5 rounded-full bg-border" />
            </div>
            <span className="ml-2 text-[11px] text-muted-foreground">dripl.app/</span>
          </div>
          <div className="relative aspect-[16/10] sm:aspect-[16/8.5] bg-card flex items-center justify-center">
            <Image
              src="/landing.png"
              alt="Dripl canvas showing a hand-drawn workflow"
              fill
              sizes="(max-width: 768px) 94vw, 1056px"
              className="object-contain object-center dark:hidden"
              loading="eager"
              unoptimized
            />
            <Image
              src="/landing-dark.png"
              alt="Dripl canvas in dark mode with hand-drawn shapes and editing tools"
              fill
              sizes="(max-width: 768px) 94vw, 1056px"
              className="hidden object-contain object-center dark:block"
              loading="eager"
              unoptimized
            />
          </div>
        </div>
      </section>

      <section id="how" className="scroll-mt-24 py-14 sm:py-20 text-center px-5 font-ui">
        <h2 className="font-pixel text-[28px] md:text-[36px] leading-tight">
          Your ideas are scattered.
          <br />
          They don&apos;t have to be.
        </h2>
        <p className="mx-auto mt-4 max-w-md text-[15px] text-muted-foreground leading-relaxed">
          Replace scattered docs and screenshots with one shared workspace that stays easy to scan.
        </p>
      </section>

      <section
        id="features"
        className="scroll-mt-24 mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16 lg:px-12 font-ui"
      >
        <h2 className="font-pixel text-[24px] mb-10">Built so you actually use it</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(f => (
            <article
              key={f.title}
              className="group rounded-lg border border-border bg-card p-5 transition-colors hover:bg-secondary"
            >
              <f.icon className="h-5 w-5 text-tool-active-text mb-4" />
              <h3 className="text-[15px] font-medium mb-1">{f.title}</h3>
              <p className="text-[13px] leading-relaxed text-muted-foreground">{f.desc}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="relative mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-16 lg:px-12">
        <div className="relative overflow-hidden rounded-2xl bg-card border border-border">
          <div className="absolute inset-0">
            <Image
              src="/maple.webp"
              alt=""
              fill
              sizes="52vw"
              unoptimized
              className="object-cover opacity-30 mix-blend-multiply pointer-events-none dark:mix-blend-screen dark:opacity-15"
            />
          </div>
          <div className="relative z-10 flex flex-col items-center py-12 sm:py-20 px-5 text-center">
            <p className="text-[15px] text-muted-foreground mb-2">
              Keep every decision and draft in one place.
            </p>
            <div className="flex items-center gap-2 mb-6">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-action text-white">
                <PenLine className="h-4 w-4" />
              </div>
              <span className="font-pixel text-3xl text-action-text">Dripl</span>
            </div>
            <p className="font-handwritten text-tool-active-text text-[30px] mb-4">
              simple, clean, collaborative
            </p>
            <Link
              href="/signup"
              className="rounded-md bg-action px-6 py-2.5 text-[13px] font-medium text-white transition-colors hover:bg-action-hover"
            >
              Create your workspace
            </Link>
          </div>
        </div>
      </section>

      <section id="faq" className="scroll-mt-24 mx-auto max-w-2xl px-5 py-12 sm:py-16 font-ui">
        <h2 className="text-center font-pixel text-[24px] mb-10">FAQ</h2>
        <FaqAccordion faqs={faqs} />
      </section>

      <footer className="border-t border-border bg-card py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-6 px-5 sm:px-8 md:flex-row md:justify-between lg:px-12">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-md bg-action text-white">
              <PenLine className="h-3.5 w-3.5" />
            </div>
            <span className="font-pixel text-sm text-action-text">Dripl</span>
          </div>
          <div className="flex flex-wrap justify-center gap-x-6 gap-y-3 text-[12px] text-muted-foreground">
            <Link href="/canvas" className="hover:text-foreground">
              Canvas
            </Link>
            <Link href="/templates" className="hover:text-foreground">
              Templates
            </Link>
            <Link href="/library" className="hover:text-foreground">
              Shape library
            </Link>
            <a href="https://github.com/pulkit777exe/dripl" className="hover:text-foreground">
              GitHub
            </a>
          </div>
          <p className="text-[11px] text-muted-foreground">
            © {new Date().getFullYear()} Dripl. All rights reserved.
          </p>
        </div>
      </footer>
    </main>
  );
}
