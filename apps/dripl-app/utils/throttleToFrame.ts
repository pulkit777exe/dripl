export interface ThrottledToFrame<TArgs extends unknown[]> {
  (...args: TArgs): void;
  cancel(): void;
  flush(): void;
  readonly pending: boolean;
}

export function throttleToFrame<TArgs extends unknown[]>(
  fn: (...args: TArgs) => void
): ThrottledToFrame<TArgs> {
  let frameId: number | null = null;
  let latestArgs: TArgs | null = null;

  const run = () => {
    frameId = null;
    const args = latestArgs;
    latestArgs = null;
    if (args) fn(...args);
  };

  const throttled = ((...args: TArgs) => {
    latestArgs = args;
    if (frameId !== null) return;
    frameId = requestAnimationFrame(run);
  }) as ThrottledToFrame<TArgs>;

  throttled.cancel = () => {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
    latestArgs = null;
  };

  throttled.flush = () => {
    if (frameId !== null) cancelAnimationFrame(frameId);
    run();
  };

  Object.defineProperty(throttled, 'pending', {
    get: () => frameId !== null,
  });

  return throttled;
}
