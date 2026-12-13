import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';

const loadInitialScene = vi.fn();
const setElements = vi.fn();
const storeState = {
  elements: [] as DriplElement[],
  isDrawing: false,
  currentStrokeColor: '#1e1e1e',
};

vi.mock('@/lib/scene-loader', () => ({
  loadInitialScene: (...args: unknown[]) => loadInitialScene(...args),
}));

vi.mock('@/components/canvas/RoughCanvas', () => ({ default: () => null }));
vi.mock('@/components/canvas/CanvasErrorBoundary', () => ({
  CanvasErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/lib/store', () => {
  const noop = () => {};
  const state = () => ({
    ...storeState,
    setElements,
    setSelectedIds: noop,
    setRoomSlug: noop,
    setReadOnly: noop,
    setCurrentStrokeColor: noop,
    setTheme: noop,
    setZoom: noop,
    setPan: noop,
    setCurrentBackgroundColor: noop,
    setCurrentStrokeWidth: noop,
    setCurrentRoughness: noop,
    setCurrentStrokeStyle: noop,
    setCurrentFillStyle: noop,
    setActiveTool: noop,
    setCanvasBackground: noop,
  });
  const selector = (sel: (s: Record<string, unknown>) => unknown) => sel(state());
  const useCanvasStore = Object.assign(selector, {
    getState: () => ({ ...state(), clearSelection: noop }),
    subscribe: () => () => {},
  });
  return { useCanvasStore };
});

import { CanvasBootstrap } from '@/components/canvas/CanvasBootstrap';

function element(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    strokeColor: '#000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    version: 1,
    versionNonce: 1,
    updated: 1,
  } as DriplElement;
}

function makeParent(elements: DriplElement[]) {
  const observed: number[] = [];
  function Parent({ tick }: { tick: number }) {
    observed.push(tick);
    return <CanvasBootstrap mode="file" theme="light" initialData={{ elements, appState: null }} />;
  }
  return { Parent, observed };
}

describe('CanvasBootstrap file-mode commit storm', () => {
  beforeEach(() => {
    loadInitialScene.mockReset();
    setElements.mockReset();
    storeState.elements = [];
  });

  it('applies a non-empty file scene once across many parent re-renders', async () => {
    const elements = [element('a'), element('b')];
    loadInitialScene.mockImplementation(async () => ({ elements, appState: null }));

    const { Parent } = makeParent(elements);
    const { rerender } = render(<Parent tick={0} />);

    for (let tick = 1; tick <= 10; tick += 1) {
      rerender(<Parent tick={tick} />);
    }

    await new Promise(resolve => setTimeout(resolve, 0));

    expect(setElements).toHaveBeenCalledTimes(1);
    expect(loadInitialScene).toHaveBeenCalledTimes(1);
    expect(setElements.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('does not reload when the parent re-renders with the same scene', async () => {
    const elements = [element('a')];
    loadInitialScene.mockImplementation(async () => ({ elements, appState: null }));

    const { Parent } = makeParent(elements);
    const { rerender } = render(<Parent tick={0} />);
    for (let tick = 1; tick <= 5; tick += 1) rerender(<Parent tick={tick} />);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(loadInitialScene).toHaveBeenCalledTimes(1);
  });

  it('still reloads when the scene itself changes', async () => {
    loadInitialScene.mockImplementation(async () => ({ elements: [element('a')], appState: null }));

    function Parent({ elements }: { elements: DriplElement[] }) {
      return (
        <CanvasBootstrap mode="file" theme="light" initialData={{ elements, appState: null }} />
      );
    }

    const { rerender } = render(<Parent elements={[element('a')]} />);
    await new Promise(resolve => setTimeout(resolve, 0));
    rerender(<Parent elements={[element('b')]} />);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(loadInitialScene).toHaveBeenCalledTimes(2);
  });

  it('keeps the empty-scene control at one store write', async () => {
    loadInitialScene.mockImplementation(async () => ({ elements: [], appState: null }));

    const { Parent } = makeParent([]);
    const { rerender } = render(<Parent tick={0} />);
    for (let tick = 1; tick <= 5; tick += 1) rerender(<Parent tick={tick} />);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(setElements).toHaveBeenCalledTimes(1);
  });
});
