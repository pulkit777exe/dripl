import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { throttleToFrame } from '../../utils/throttleToFrame';

describe('throttleToFrame', () => {
  let frames: Map<number, FrameRequestCallback>;
  let nextId: number;

  beforeEach(() => {
    frames = new Map();
    nextId = 1;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextId++;
      frames.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function runFrame(): void {
    const scheduled = [...frames.entries()];
    frames.clear();
    for (const [, cb] of scheduled) cb(0);
  }

  it('collapses a burst inside one frame into a single call', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);

    for (let i = 1; i <= 40; i++) throttled(i);

    runFrame();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('applies the LAST value of a burst, not the first', () => {
    const seen: number[] = [];
    const throttled = throttleToFrame((n: number) => seen.push(n));

    throttled(1);
    throttled(2);
    throttled(3);
    runFrame();

    expect(seen).toEqual([3]);
  });

  it('does not fire on the leading event, only on the frame', () => {
    const spy = vi.fn();
    throttleToFrame(spy)(1);

    expect(spy).not.toHaveBeenCalled();
    runFrame();
    expect(spy).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('schedules a new frame after the previous one ran', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);

    throttled(1);
    runFrame();
    throttled(2);
    runFrame();
    throttled(3);
    runFrame();

    expect(spy).toHaveBeenCalledTimes(3);
    expect(spy).toHaveBeenNthCalledWith(2, 2);
    expect(spy).toHaveBeenNthCalledWith(3, 3);
  });

  it('drops the pending call on cancel', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);

    throttled(1);
    throttled(2);
    expect(throttled.pending).toBe(true);

    throttled.cancel();
    runFrame();

    expect(spy).not.toHaveBeenCalled();
    expect(throttled.pending).toBe(false);
  });

  it('is safe to cancel with nothing scheduled', () => {
    const throttled = throttleToFrame(vi.fn());
    expect(() => throttled.cancel()).not.toThrow();
    expect(() => throttled.cancel()).not.toThrow();
  });

  it('runs the pending call immediately on flush', () => {
    const seen: number[] = [];
    const throttled = throttleToFrame((n: number) => seen.push(n));

    throttled(1);
    throttled(7);
    throttled.flush();

    expect(seen).toEqual([7]);
    runFrame();
    expect(seen).toEqual([7]);
  });

  it('is safe to flush with nothing scheduled', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);
    throttled.flush();
    expect(spy).not.toHaveBeenCalled();
  });

  it('schedules a fresh frame when fn re-enters the wrapper', () => {
    const seen: number[] = [];
    const throttled = throttleToFrame((n: number) => {
      seen.push(n);
      if (n === 1) throttled(99);
    });

    throttled(1);
    runFrame();
    expect(seen).toEqual([1]);

    runFrame();
    expect(seen).toEqual([1, 99]);
  });

  it('reports pending false immediately after a frame runs', () => {
    const throttled = throttleToFrame(vi.fn());
    throttled(1);
    expect(throttled.pending).toBe(true);
    runFrame();
    expect(throttled.pending).toBe(false);
  });

  it('requests exactly one frame for a whole burst', () => {
    const throttled = throttleToFrame(vi.fn());

    for (let i = 0; i < 40; i++) throttled(i);
    expect(frames.size).toBe(1);

    runFrame();
    expect(frames.size).toBe(0);

    throttled(41);
    expect(frames.size).toBe(1);
  });

  it('cancels the scheduled frame when flushing', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);

    throttled(1);
    expect(frames.size).toBe(1);

    throttled.flush();
    expect(spy).toHaveBeenCalledExactlyOnceWith(1);
    expect(frames.size).toBe(0);
  });

  it('forwards every argument, not just the first', () => {
    const spy = vi.fn();
    const throttled = throttleToFrame(spy);

    throttled(1, 'two', { three: true });
    runFrame();

    expect(spy).toHaveBeenCalledWith(1, 'two', { three: true });
  });
});
