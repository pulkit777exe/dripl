import { Skeleton } from '@/components/ui/LoadingState';

// Shown while a route's server render waits on the API, including the first
// request after a Render Free instance wakes from sleep.
export default function RootLoading() {
  return (
    <div className="flex h-dvh w-full flex-col bg-background" role="status" aria-label="Loading">
      <div className="flex items-center justify-between border-b border-border bg-card px-4 py-3">
        <Skeleton className="h-7 w-24" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-9 rounded-lg" />
          <Skeleton className="h-9 w-20 rounded-lg" />
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-xl space-y-3">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-64 w-full rounded-2xl" />
          <div className="flex gap-3">
            <Skeleton className="h-4 w-1/4" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        </div>
      </div>
    </div>
  );
}
