import { describe, it, expect, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { selectEraserCursorPosition, useCanvasStore } from '@/lib/store';

describe('eraser cursor subscription', () => {
  let commits = 0;

  function Probe() {
    useCanvasStore(selectEraserCursorPosition);
    commits += 1;
    return null;
  }

  beforeEach(() => {
    commits = 0;
    useCanvasStore.setState({ activeTool: 'select', cursorPosition: null });
  });

  it('does not re-render on pointer moves while another tool is selected', () => {
    const mounted = render(<Probe />);
    const baseline = commits;

    for (let i = 0; i < 20; i++) {
      act(() => useCanvasStore.getState().setCursorPosition({ x: i * 10, y: i * 5 }));
    }

    expect(commits - baseline).toBe(0);
    mounted.unmount();
  });

  it('does re-render on pointer moves while the eraser is selected', () => {
    useCanvasStore.setState({ activeTool: 'eraser' });
    const mounted = render(<Probe />);
    const baseline = commits;

    for (let i = 0; i < 20; i++) {
      act(() => useCanvasStore.getState().setCursorPosition({ x: i * 10, y: i * 5 }));
    }

    expect(commits).toBeGreaterThan(baseline);
    mounted.unmount();
  });

  it('subscribes again when the eraser becomes the active tool', () => {
    const mounted = render(<Probe />);

    act(() => useCanvasStore.getState().setActiveTool('eraser'));
    const baseline = commits;
    act(() => useCanvasStore.getState().setCursorPosition({ x: 5, y: 5 }));

    expect(commits).toBeGreaterThan(baseline);
    mounted.unmount();
  });

  it('ignores the stored position until the eraser is selected', () => {
    useCanvasStore.setState({ activeTool: 'select', cursorPosition: { x: 99, y: 99 } });
    const mounted = render(<Probe />);
    const baseline = commits;

    act(() => useCanvasStore.getState().setCursorPosition({ x: 100, y: 100 }));

    expect(commits - baseline).toBe(0);
    mounted.unmount();
  });
});
