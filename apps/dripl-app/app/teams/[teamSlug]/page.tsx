import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function TeamWorkspacePage() {
  return (
    <section className="mx-auto max-w-xl px-5 py-16 sm:px-8">
      <h1 className="text-3xl font-semibold tracking-tight">Team workspaces are unavailable</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Open a collaboration room to work on a canvas with people who have access.
      </p>
      <Button asChild className="mt-6 min-h-11">
        <Link href="/teams">Open collaboration rooms</Link>
      </Button>
    </section>
  );
}
