import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logError } from '@dripl/common';
import type { DriplElement } from '@dripl/common';

const loadCanvasSnapshotFromIndexedDB = vi.fn();
const saveLocalCanvasToIndexedDB = vi.fn();
const loadLocalCanvasFromStorage = vi.fn();
const loadInitialScene = vi.fn();
const startPerformanceObservers = vi.fn();

vi.mock('@dripl/common', async importOriginal => ({
  ...(await importOriginal<typeof import('@dripl/common')>()),
  logWarn: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

vi.mock('@/components/canvas/RoughCanvas', () => ({ default: () => <div data-testid="canvas" /> }));
vi.mock('@/components/canvas/CanvasErrorBoundary', () => ({
  CanvasErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/lib/canvas-db', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/canvas-db')>()),
  saveLocalCanvasToIndexedDB: (...args: unknown[]) => saveLocalCanvasToIndexedDB(...args),
  loadCanvasSnapshotFromIndexedDB: (...args: unknown[]) => loadCanvasSnapshotFromIndexedDB(...args),
}));

vi.mock('@/utils/localCanvasStorage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/localCanvasStorage')>()),
  loadLocalCanvasFromStorage: () => loadLocalCanvasFromStorage(),
}));

vi.mock('@/lib/scene-loader', () => ({
  loadInitialScene: (...args: unknown[]) => loadInitialScene(...args),
}));

vi.mock('@/utils/performance-observers', () => ({
  startPerformanceObservers: () => startPerformanceObservers(),
}));

import { useCanvasStore } from '@/lib/store';
import { CanvasBootstrap, fileSceneKeyFor } from '@/components/canvas/CanvasBootstrap';

function element(id: string, version = 1): DriplElement {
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
    version,
    versionNonce: version,
    updated: version,
  } as DriplElement;
}

const emptyStorage = {
  elements: null,
  appState: null,
} as ReturnType<typeof loadLocalCanvasFromStorage>;

async function settle() {
  for (let turn = 0; turn < 10; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function storeIds() {
  return useCanvasStore.getState().elements.map(e => e.id);
}

function replaceButton() {
  return document.querySelector('.replace-btn');
}

beforeEach(() => {
  loadCanvasSnapshotFromIndexedDB.mockReset().mockResolvedValue(null);
  saveLocalCanvasToIndexedDB.mockReset().mockResolvedValue('saved');
  loadLocalCanvasFromStorage.mockReset().mockReturnValue(emptyStorage);
  loadInitialScene.mockReset().mockResolvedValue({ elements: [], appState: null });
  startPerformanceObservers.mockReset();
  vi.mocked(logError).mockClear();
  document.body.innerHTML = '';
  useCanvasStore.setState({
    elements: [],
    selectedIds: new Set<string>(),
    isDrawing: false,
    roomSlug: null,
    readOnly: false,
    currentStrokeColor: '#1e1e1e',
    zoom: { value: 1 },
    panX: 0,
    panY: 0,
  } as never);
});

describe('fileSceneKeyFor with an unserializable app state', () => {
  function cyclicAppState() {
    const appState: Record<string, unknown> = { zoom: 2 };
    appState.self = appState;
    return appState;
  }

  it('keys the scene from its elements with an empty app-state segment', () => {
    const one = element('a');
    const key = fileSceneKeyFor({ elements: [one], appState: cyclicAppState() });

    expect(key).toBe(`${one.id}@${one.version}|`);
    expect(fileSceneKeyFor({ elements: [one], appState: { zoom: 2 } })).not.toBe(
      `${one.id}@${one.version}|`
    );
  });

  it('still distinguishes scenes whose app state cannot be serialized', () => {
    const a = fileSceneKeyFor({ elements: [element('one')], appState: cyclicAppState() });
    const b = fileSceneKeyFor({ elements: [element('two')], appState: cyclicAppState() });

    expect(a).not.toBe(b);
    expect(a).not.toBe(
      fileSceneKeyFor({ elements: [element('one', 2)], appState: cyclicAppState() })
    );
  });

  it('gives two identical unserializable scenes the same key', () => {
    expect(fileSceneKeyFor({ elements: [element('one')], appState: cyclicAppState() })).toBe(
      fileSceneKeyFor({ elements: [element('one')], appState: cyclicAppState() })
    );
  });
});

describe('CanvasBootstrap file mode with an unusable scene', () => {
  it('leaves the existing scene alone and reports nothing', async () => {
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue(null);

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    expect(storeIds()).toEqual(['mine']);
    expect(logError).not.toHaveBeenCalled();
    expect(screen.queryByText('Loading canvas...')).toBeNull();
    expect(screen.getByTestId('canvas')).toBeInTheDocument();
  });

  it('does not ask for confirmation when there is no scene to apply', async () => {
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue(null);

    render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();

    expect(replaceButton()).toBeNull();
    expect(storeIds()).toEqual(['mine']);
  });

  it('does apply a scene when one is returned', async () => {
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    render(
      <CanvasBootstrap
        mode="file"
        theme="light"
        replaceExisting
        initialData={{ elements: [], appState: null }}
      />
    );
    await settle();

    expect(storeIds()).toEqual(['theirs']);
    expect(logError).not.toHaveBeenCalled();
  });
});

describe('CanvasBootstrap file mode cancelled while asking', () => {
  async function mountAwaitingConfirmation() {
    act(() => {
      useCanvasStore.getState().setElements([element('mine')], { skipHistory: true });
    });
    loadInitialScene.mockResolvedValue({ elements: [element('theirs')], appState: null });

    const view = render(
      <CanvasBootstrap mode="file" theme="light" initialData={{ elements: [], appState: null }} />
    );
    await settle();
    return view;
  }

  it('removes its own prompt when the mount is torn down mid-question', async () => {
    const view = await mountAwaitingConfirmation();
    expect(storeIds()).toEqual(['mine']);
    expect(replaceButton()).not.toBeNull();

    view.unmount();
    await settle();

    expect(replaceButton()).toBeNull();
    expect(storeIds()).toEqual(['mine']);
  });

  it("leaves a sibling instance's prompt alone when this one is torn down", async () => {
    const first = await mountAwaitingConfirmation();
    const second = await mountAwaitingConfirmation();
    expect(document.querySelectorAll('.replace-btn')).toHaveLength(2);

    first.unmount();
    await settle();

    const remaining = replaceButton();
    expect(remaining).not.toBeNull();
    expect(document.querySelectorAll('.replace-btn')).toHaveLength(1);

    await act(async () => {
      fireEvent.click(remaining!);
    });
    await settle();

    expect(replaceButton()).toBeNull();
    expect(storeIds()).toEqual(['theirs']);

    second.unmount();
  });

  it('applies the scene when the mount is still live', async () => {
    await mountAwaitingConfirmation();

    const replace = replaceButton();
    expect(replace).not.toBeNull();
    await act(async () => {
      fireEvent.click(replace!);
    });
    await settle();

    await waitFor(() => expect(storeIds()).toEqual(['theirs']));
    expect(replaceButton()).toBeNull();
  });
});

export const UNCOVERED_STALE_MODAL_SWEEP =
  'CanvasBootstrap.tsx:245-246 — reachable only via the unscoped stale-modal query';
