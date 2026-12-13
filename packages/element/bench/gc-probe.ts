import { PerformanceObserver } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

export interface GcMeasurement {
  gcEvents: number;
  gcPauseMs: number;
}

export async function measureGc(body: () => void): Promise<GcMeasurement> {
  let gcEvents = 0;
  let gcPauseMs = 0;
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      gcEvents += 1;
      gcPauseMs += entry.duration;
    }
  });
  observer.observe({ entryTypes: ['gc'] });

  try {
    body();
    await sleep(0);
    await sleep(0);
  } finally {
    observer.disconnect();
  }

  return { gcEvents, gcPauseMs: Number(gcPauseMs.toFixed(3)) };
}
