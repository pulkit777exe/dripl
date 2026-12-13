import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { RemoteCursors } from '@/components/canvas/RemoteCursors';
import type { RemoteCursor } from '@/lib/store';

function cursor(x: number, y: number, userName = 'Ada'): RemoteCursor {
  return { x, y, userName, color: '#123456', updatedAt: 1 };
}

function seed(
  remoteCursors: Array<[string, RemoteCursor]>,
  extra: Partial<{ userId: string | null; zoom: number; panX: number; panY: number }> = {}
) {
  useCanvasStore.setState({
    remoteCursors: new Map(remoteCursors),
    userId: 'me',
    zoom: 1,
    panX: 0,
    panY: 0,
    ...extra,
  });
}

function settle(frames = 40) {
  act(() => {
    for (let i = 0; i < frames; i++) vi.advanceTimersToNextFrame();
  });
}

function arrive(id: string, x: number, y: number, userName = 'Ada') {
  const merge = (next: RemoteCursor) => {
    const map = new Map(useCanvasStore.getState().remoteCursors);
    map.set(id, next);
    useCanvasStore.setState({ remoteCursors: map });
  };
  act(() => merge(cursor(x - 20, y, userName)));
  settle();
  act(() => merge(cursor(x, y, userName)));
  settle();
}

function markers(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('div.z-50'));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('RemoteCursors positioning', () => {
  it('positions a remote cursor at world × zoom + pan', () => {
    seed([], { zoom: 2, panX: 10, panY: -5 });
    const { container } = render(<RemoteCursors />);

    arrive('peer', 100, 50);

    const marker = markers(container)[0]!;
    expect(marker.style.left).toBe('210px');
    expect(marker.style.top).toBe('95px');
    expect(marker.style.transform).toBe('translate(-50%, -50%)');
    expect(marker).toHaveTextContent('Ada');
  });

  it('re-maps the same world point when the viewport moves', () => {
    seed([], { zoom: 2, panX: 10, panY: -5 });
    const { container } = render(<RemoteCursors />);
    arrive('peer', 100, 50);
    const before = markers(container)[0]!;
    expect(before.style.left).toBe('210px');

    act(() => {
      useCanvasStore.setState({ zoom: 4, panX: -300, panY: 12 });
    });

    const after = markers(container)[0]!;
    expect(after.style.left).toBe('100px');
    expect(after.style.top).toBe('212px');
  });

  it('never renders the local user cursor', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);

    arrive('peer', 100, 100);
    act(() => {
      const map = new Map(useCanvasStore.getState().remoteCursors);
      map.set('me', cursor(10, 10, 'Me'));
      map.set('peer', cursor(120, 100));
      useCanvasStore.setState({ remoteCursors: map });
    });
    settle();

    expect(container).toHaveTextContent('Ada');
    expect(container).not.toHaveTextContent('Me');
    expect(markers(container)).toHaveLength(1);
  });

  it('renders every cursor when the local user is unknown', () => {
    seed([], { userId: null });
    const { container } = render(<RemoteCursors />);

    arrive('a', 1, 1, 'Ada');
    arrive('b', 200, 200, 'Bo');

    expect(container).toHaveTextContent('Ada');
    expect(container).toHaveTextContent('Bo');
  });

  it('never intercepts pointer events on the overlay', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);
    arrive('peer', 0, 0);

    expect(markers(container)[0]!.className).toContain('pointer-events-none');
  });

  it('renders nothing when there are no remote cursors', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);
    settle();
    expect(container).toBeEmptyDOMElement();
  });

  it('removes a cursor once another collaborator leaves', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);
    arrive('peer', 10, 10);
    arrive('other', 300, 300, 'Bo');
    expect(container).toHaveTextContent('Ada');
    expect(container).toHaveTextContent('Bo');

    act(() => {
      const map = new Map(useCanvasStore.getState().remoteCursors);
      map.delete('other');
      map.set('peer', cursor(400, 300));
      useCanvasStore.setState({ remoteCursors: map });
    });
    settle();

    expect(container).toHaveTextContent('Ada');
    expect(container).not.toHaveTextContent('Bo');
  });
});

describe('RemoteCursors interpolation publish gaps', () => {
  it('does not render a collaborator who has not moved their cursor', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);

    act(() => {
      useCanvasStore.setState({
        remoteCursors: new Map([['peer', cursor(10, 10)]]),
      });
    });
    settle();

    expect(container).toBeEmptyDOMElement();

    act(() => {
      useCanvasStore.setState({
        remoteCursors: new Map([['peer', cursor(11, 10)]]),
      });
    });
    settle();

    expect(container).toHaveTextContent('Ada');
  });

  it('keeps a ghost cursor on screen after the last collaborator leaves', () => {
    seed([]);
    const { container } = render(<RemoteCursors />);
    arrive('peer', 10, 10);
    expect(container).toHaveTextContent('Ada');

    act(() => {
      useCanvasStore.setState({ remoteCursors: new Map() });
    });
    settle();

    expect(container).toHaveTextContent('Ada');
  });
});
