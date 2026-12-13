import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PerfModule = typeof import('../../utils/performance');

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  performance.clearMarks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadPerformance(options: { production?: boolean; noWindow?: boolean } = {}) {
  vi.resetModules();
  if (options.production) {
    vi.stubEnv('NODE_ENV', 'production');
  }
  if (options.noWindow) {
    vi.stubGlobal('window', undefined);
  }
  const mod: PerfModule = await import('../../utils/performance');
  return mod;
}

describe('debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('waits for the full delay before invoking the wrapped function', async () => {
    const { debounce } = await loadPerformance();
    const spy = vi.fn<(value: string) => void>();
    const debounced = debounce(spy, 100);

    debounced('a');
    expect(spy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(99);
    expect(spy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('a');
  });

  it('collapses a burst of calls into a single invocation carrying the last arguments', async () => {
    const { debounce } = await loadPerformance();
    const spy = vi.fn<(n: number) => void>();
    const debounced = debounce(spy, 100);

    debounced(1);
    vi.advanceTimersByTime(60);
    debounced(2);
    vi.advanceTimersByTime(60);
    debounced(3);
    expect(spy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(3);
  });

  it('fires again on a later call after the previous one has run', async () => {
    const { debounce } = await loadPerformance();
    const spy = vi.fn<(n: number) => void>();
    const debounced = debounce(spy, 50);

    debounced(1);
    vi.advanceTimersByTime(50);
    expect(spy).toHaveBeenCalledTimes(1);

    debounced(2);
    vi.advanceTimersByTime(50);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls).toEqual([[1], [2]]);
  });

  it('forwards every argument of the surviving call', async () => {
    const { debounce } = await loadPerformance();
    const spy = vi.fn<(x: number, y: number, label: string) => void>();
    const debounced = debounce(spy, 10);

    debounced(9, 9, 'stale');
    vi.advanceTimersByTime(5);
    debounced(1, 2, 'fresh');
    vi.advanceTimersByTime(10);

    expect(spy).toHaveBeenCalledWith(1, 2, 'fresh');
  });
});

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('invokes the wrapped function immediately on the leading edge', async () => {
    const { throttle } = await loadPerformance();
    const spy = vi.fn<(value: string) => void>();
    const throttled = throttle(spy, 100);

    throttled('first');

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('first');
  });

  it('drops calls inside the window and admits the next one after it elapses', async () => {
    const { throttle } = await loadPerformance();
    const spy = vi.fn<(n: number) => void>();
    const throttled = throttle(spy, 100);

    throttled(1);
    throttled(2);
    throttled(3);
    expect(spy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(99);
    throttled(4);
    expect(spy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    throttled(5);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls).toEqual([[1], [5]]);
  });

  it('does not re-invoke the wrapped function when the throttle re-arms', async () => {
    const { throttle } = await loadPerformance();
    const spy = vi.fn<(value: string) => void>();
    const throttled = throttle(spy, 20);

    throttled('x');
    vi.advanceTimersByTime(500);

    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('perfMark / perfMeasure with instrumentation enabled', () => {
  it('forwards the name to performance.mark', async () => {
    const { perfMark } = await loadPerformance();
    const mark = vi.spyOn(performance, 'mark');

    perfMark('draw:start');

    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith('draw:start');
  });

  it('returns the duration of the measure entry it created', async () => {
    const { perfMeasure } = await loadPerformance();
    vi.spyOn(performance, 'measure').mockReturnValue({ duration: 12.5 } as PerformanceMeasure);
    const clearMarks = vi.spyOn(performance, 'clearMarks');

    const duration = perfMeasure('draw', 'draw:start', 'draw:end');

    expect(duration).toBe(12.5);
    expect(performance.measure).toHaveBeenCalledWith('draw', 'draw:start', 'draw:end');
    expect(clearMarks).toHaveBeenCalledWith('draw:start');
    expect(clearMarks).toHaveBeenCalledWith('draw:end');
  });

  it('clears both endpoint marks so the buffer does not grow per frame', async () => {
    const { perfMark, perfMeasure } = await loadPerformance();
    const clearMarks = vi.spyOn(performance, 'clearMarks');

    perfMark('draw:start');
    perfMark('draw:end');
    perfMeasure('draw', 'draw:start', 'draw:end');

    expect(clearMarks.mock.calls).toEqual([['draw:start'], ['draw:end']]);
    expect(() => performance.measure('draw', 'draw:start', 'draw:end')).toThrow();
  });

  it('returns 0 when an endpoint mark was never set', async () => {
    const { perfMeasure } = await loadPerformance();

    expect(() => perfMeasure('m', 'never-marked-start', 'never-marked-end')).not.toThrow();
    expect(perfMeasure('m', 'never-marked-start', 'never-marked-end')).toBe(0);
  });

  it('returns a finite non-negative duration on the success path', async () => {
    const { perfMark, perfMeasure } = await loadPerformance();

    perfMark('t:start');
    perfMark('t:end');
    const duration = perfMeasure('t', 't:start', 't:end');

    expect(Number.isFinite(duration)).toBe(true);
    expect(duration).toBeGreaterThanOrEqual(0);
  });
});

describe('useRenderTiming', () => {
  it('marks the start immediately and the end plus a measure when the cleanup runs', async () => {
    const { useRenderTiming } = await loadPerformance();
    const mark = vi.spyOn(performance, 'mark');
    const measure = vi.spyOn(performance, 'measure');

    const done = useRenderTiming('CanvasBoard');
    expect(typeof done).toBe('function');

    expect(mark).toHaveBeenCalledTimes(1);
    expect(mark).toHaveBeenCalledWith('CanvasBoard:render:start');
    expect(measure).not.toHaveBeenCalled();

    done?.();

    expect(mark).toHaveBeenCalledWith('CanvasBoard:render:end');
    expect(measure).toHaveBeenCalledTimes(1);
    expect(measure).toHaveBeenCalledWith(
      'CanvasBoard:render',
      'CanvasBoard:render:start',
      'CanvasBoard:render:end'
    );
  });

  it('namespaces the marks by component name', async () => {
    const { useRenderTiming } = await loadPerformance();
    const mark = vi.spyOn(performance, 'mark');

    useRenderTiming('Alpha')?.();
    useRenderTiming('Beta')?.();

    expect(mark.mock.calls.map(call => call[0])).toEqual([
      'Alpha:render:start',
      'Alpha:render:end',
      'Beta:render:start',
      'Beta:render:end',
    ]);
  });

  it('emits the start mark during the hook call itself', async () => {
    const { useRenderTiming } = await loadPerformance();
    const mark = vi.spyOn(performance, 'mark');

    const before = mark.mock.calls.length;
    useRenderTiming('Sync');

    expect(mark.mock.calls.length).toBe(before + 1);
  });
});

describe('performance instrumentation in a production build', () => {
  it('neither marks nor measures when NODE_ENV is production', async () => {
    const { perfMark } = await loadPerformance({ production: true });
    const mark = vi.spyOn(performance, 'mark');
    const measure = vi.spyOn(performance, 'measure').mockImplementation((): PerformanceMeasure => {
      throw new Error('performance.measure must not be reached in production');
    });

    expect(() => perfMark('prod:start')).not.toThrow();
    expect(mark).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  it('reports a zero duration without touching performance.measure', async () => {
    const { perfMeasure } = await loadPerformance({ production: true });
    const measure = vi.spyOn(performance, 'measure');
    const clearMarks = vi.spyOn(performance, 'clearMarks');

    expect(perfMeasure('m', 'a', 'b')).toBe(0);
    expect(measure).not.toHaveBeenCalled();
    expect(clearMarks).not.toHaveBeenCalled();
  });

  it('still returns a callable cleanup with instrumentation disabled', async () => {
    const { useRenderTiming } = await loadPerformance({ production: true });
    const mark = vi.spyOn(performance, 'mark');

    const done = useRenderTiming('Prod');
    expect(typeof done).toBe('function');

    expect(() => done?.()).not.toThrow();
    expect(mark).not.toHaveBeenCalled();
  });
});

describe('performance instrumentation with ?perf=1', () => {
  it('marks and measures in production when ?perf=1 is present', async () => {
    const mod = await loadPerformance({ production: true });
    window.history.pushState({}, '', '/?perf=1');
    mod.resetPerfMeasurementCache();

    const mark = vi.spyOn(performance, 'mark');
    mod.perfMark('flag:start');
    expect(mark).toHaveBeenCalledWith('flag:start');

    performance.mark('flag:a');
    performance.mark('flag:b');
    expect(mod.perfMeasure('flag:m', 'flag:a', 'flag:b')).toBeGreaterThanOrEqual(0);
    performance.clearMarks();
  });

  it('stays off in production without the flag, even on the same import', async () => {
    const mod = await loadPerformance({ production: true });
    window.history.pushState({}, '', '/');
    mod.resetPerfMeasurementCache();

    const mark = vi.spyOn(performance, 'mark');
    mod.perfMark('noflag:start');
    expect(mark).not.toHaveBeenCalled();
    expect(mod.perfMeasure('m', 'a', 'b')).toBe(0);
  });

  it('caches the verdict per page load until the test hook resets it', async () => {
    const mod = await loadPerformance({ production: true });
    window.history.pushState({}, '', '/?perf=1');
    mod.resetPerfMeasurementCache();
    expect(mod.isPerfMeasurementEnabled()).toBe(true);

    window.history.pushState({}, '', '/');
    expect(mod.isPerfMeasurementEnabled()).toBe(true);
    mod.resetPerfMeasurementCache();
    expect(mod.isPerfMeasurementEnabled()).toBe(false);
  });
});

describe('useRenderTiming without a window', () => {
  it('returns undefined so a server render never touches performance', async () => {
    const { useRenderTiming } = await loadPerformance({ noWindow: true });
    const mark = vi.spyOn(performance, 'mark');

    const done = useRenderTiming('Server');

    expect(done).toBeUndefined();
    expect(mark).not.toHaveBeenCalled();
  });

  it('degrades perfMark and perfMeasure to no-ops with no window', async () => {
    const { perfMark, perfMeasure } = await loadPerformance({ noWindow: true });
    const measure = vi.spyOn(performance, 'measure');
    const mark = vi.spyOn(performance, 'mark');

    expect(() => perfMark('ssr')).not.toThrow();
    expect(perfMeasure('m', 'a', 'b')).toBe(0);
    expect(mark).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });
});
