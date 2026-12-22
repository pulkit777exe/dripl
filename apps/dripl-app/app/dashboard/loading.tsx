import { Skeleton } from '@/components/ui/LoadingState';

export default function DashboardLoading() {
  return (
    <div className="flex h-full w-full bg-(--color-background)">
      <div className="flex-1 flex flex-col min-w-0">
        <header className="flex flex-col justify-between gap-4 border-b border-(--color-border) bg-(--color-card) px-4 py-5 sm:flex-row sm:items-center sm:px-6">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-11 w-full rounded-xl sm:max-w-64" />
        </header>

        <div className="flex-1 p-4 sm:p-6 lg:p-8 overflow-auto bg-background">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <Skeleton className="h-4 w-20" />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {[...Array(12)].map((_, i) => (
              <div key={i} className="rounded-2xl border border-border bg-card overflow-hidden">
                <Skeleton className="aspect-[1.5] w-full" />
                <div className="p-3 space-y-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
