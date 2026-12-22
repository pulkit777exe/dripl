'use client';

import { useEffect } from 'react';
import { logError } from '@dripl/common';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logError(error);
  }, [error]);

  return (
    <div
      className="flex-1 flex items-center justify-center"
      style={{ backgroundColor: 'var(--color-background)' }}
    >
      <div className="text-center">
        <h2 className="text-xl font-semibold text-foreground mb-2">Something went wrong!</h2>
        <p className="text-muted-foreground mb-4">{error.message}</p>
        <button
          onClick={reset}
          className="px-4 py-2 text-white rounded-md transition-colors"
          style={{ backgroundColor: 'var(--color-primary)' }}
        >
          Try again
        </button>
      </div>
    </div>
  );
}
