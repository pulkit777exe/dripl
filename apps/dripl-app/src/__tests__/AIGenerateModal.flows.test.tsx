import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent, cleanup } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';

let mockVisible = true;

vi.mock('@/hooks/useModalAnimation', () => ({
  useModalAnimation: () => ({ isVisible: mockVisible, modalState: 'is-open' }),
}));

import { useCanvasStore } from '@/lib/store';
import { AIGenerateModal } from '@/components/canvas/AIGenerateModal';

const SVG_NS = 'http://www.w3.org/2000/svg';

function patchPathLength(length: number) {
  const proto = Object.getPrototypeOf(document.createElementNS(SVG_NS, 'path'));
  Object.defineProperty(proto, 'getTotalLength', { configurable: true, value: () => length });
}

function rect(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    ...extra,
  } as unknown as DriplElement;
}

function seedStore(extra: Record<string, unknown> = {}) {
  useCanvasStore.setState({
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    past: [],
    future: [],
    activeTool: 'select',
    draftElement: null,
    elementLocks: new Map<string, string>(),
    aiGenerating: false,
    readOnly: false,
    ...extra,
  } as never);
}

function elements(): DriplElement[] {
  return useCanvasStore.getState().elements;
}

function selected(): string[] {
  return [...useCanvasStore.getState().selectedIds];
}

function stubFetch(payload: unknown, init: { ok?: boolean; status?: number } = {}) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => payload,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubAbortableFetch() {
  const signals: AbortSignal[] = [];
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    if (signal) signals.push(signal);
    return new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () =>
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      );
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, signals };
}

async function submit(prompt = 'A simple architecture diagram') {
  fireEvent.change(screen.getByLabelText('Describe your diagram'), { target: { value: prompt } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /generate/i }));
  });
}

async function settle(times = 6) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function generateButton(): HTMLElement {
  return screen.getByRole('button', { name: /^generat/i });
}

beforeEach(() => {
  vi.useFakeTimers();
  mockVisible = true;
  patchPathLength(42.4);
  vi.clearAllMocks();
  seedStore();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('AIGenerateModal refusals never reach the model', () => {
  it('keeps Generate disabled for an empty or whitespace-only prompt', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    expect(generateButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Describe your diagram'), {
      target: { value: '   \n  ' },
    });
    await settle();
    expect(generateButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Describe your diagram'), {
      target: { value: 'a flowchart' },
    });
    await settle();
    expect(generateButton()).toBeEnabled();
  });

  it('disables Generate and calls nothing while a request is in flight', async () => {
    const { fetchMock } = stubAbortableFetch();
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(generateButton()).toBeDisabled();
    expect(generateButton()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('Describe your diagram')).toBeDisabled();
    expect(useCanvasStore.getState().aiGenerating).toBe(true);
  });

  it('does not fire a second request when Generate is clicked again mid-flight', async () => {
    const { fetchMock } = stubAbortableFetch();
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();
    await act(async () => {
      fireEvent.click(generateButton());
    });
    await settle();

    expect(generateButton()).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(elements()).toHaveLength(0);
  });

  it('never calls the model on a view-only canvas, and closes instead', async () => {
    seedStore({ readOnly: true });
    const fetchMock = stubFetch({ elements: [rect('gen')] });
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();

    await submit();
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/view-only/i);
    expect(onClose).toHaveBeenCalled();
    expect(elements()).toHaveLength(0);
  });

  it('refuses a prompt past the length cap without calling the model', async () => {
    const fetchMock = stubFetch({ elements: [rect('gen')] });
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit('x'.repeat(2001));
    await settle();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(elements()).toHaveLength(0);
  });
});

describe('AIGenerateModal releases the busy flag on failure', () => {
  it('fires one request for two Generate clicks in the same tick', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ elements: [rect('once')] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Describe your diagram'), {
      target: { value: 'A simple architecture diagram' },
    });

    const button = generateButton();
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
      fireEvent.click(button);
    });
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(elements().map(e => e.id)).toEqual(['once']);
  });
  it('shows the failure and makes Generate usable again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('upstream exploded')));
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();
    await settle();

    expect(screen.getByRole('alert')).toHaveTextContent('upstream exploded');
    expect(useCanvasStore.getState().aiGenerating).toBe(false);
    expect(generateButton()).toBeEnabled();
    expect(generateButton()).toHaveAttribute('aria-busy', 'false');
    expect(screen.getByLabelText('Describe your diagram')).toBeEnabled();
    expect(elements()).toHaveLength(0);
  });

  it('recovers on a second attempt after a failure', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ elements: [rect('second-try')] }),
      });
    vi.stubGlobal('fetch', fetchMock);
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();
    await settle();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(generateButton());
    });
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(elements().map(e => e.id)).toEqual(['second-try']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the generic failure for a rejection that is not an Error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('network gone'));
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();
    await settle();

    expect(screen.getByRole('alert')).toHaveTextContent(/could not generate/i);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/undefined/);
    expect(useCanvasStore.getState().aiGenerating).toBe(false);
    expect(elements()).toHaveLength(0);
  });

  it('reports an unreadable body instead of a raw parse exception', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON at position 0');
        },
      })
    );
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    await submit();
    await settle();

    expect(screen.getByRole('alert')).not.toHaveTextContent(/Unexpected token/i);
    expect(useCanvasStore.getState().aiGenerating).toBe(false);
    expect(elements()).toHaveLength(0);
  });
});

describe('AIGenerateModal cancellation', () => {
  it('aborts the request in flight and closes when the backdrop is clicked', async () => {
    const { signals } = stubAbortableFetch();
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();
    await submit();

    expect(signals[0]!.aborted).toBe(false);

    await act(async () => {
      fireEvent.click(document.querySelector('.t-modal')!);
    });

    expect(signals[0]!.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not apply a result that arrives after Cancel', async () => {
    const { signals } = stubAbortableFetch();
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();
    await submit();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    });
    await settle();

    expect(signals[0]!.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(elements()).toHaveLength(0);
    expect(useCanvasStore.getState().aiGenerating).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('aborts an in-flight request when the modal is closed by its parent', async () => {
    const { signals } = stubAbortableFetch();
    const { rerender } = render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();

    rerender(<AIGenerateModal isOpen={false} onClose={vi.fn()} />);
    await settle();

    expect(signals[0]!.aborted).toBe(true);
  });

  it('aborts on Escape and prevents the default', async () => {
    const { signals } = stubAbortableFetch();
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();
    await submit();

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Escape', cancelable: true });
    });

    expect(notCancelled).toBe(false);
    expect(signals[0]!.aborted).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('AIGenerateModal applying a result', () => {
  it('adds the generated elements, selects only them, and leaves the existing scene alone', async () => {
    seedStore();
    useCanvasStore.getState().setElements([rect('existing')], { skipHistory: true });
    stubFetch({ elements: [rect('gen-a'), rect('gen-b')] });

    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();

    expect(elements().map(e => e.id)).toEqual(['existing', 'gen-a', 'gen-b']);
    expect(selected()).toEqual(['gen-a', 'gen-b']);
    expect(useCanvasStore.getState().activeTool).toBe('select');
  });

  it('keeps only the first of two generated elements that share an id', async () => {
    stubFetch({ elements: [rect('dupe'), rect('dupe', { x: 500 })] });

    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();

    expect(elements().map(e => e.id)).toEqual(['dupe']);
    expect(elements()[0]!.x).toBe(0);
    expect(selected()).toEqual(['dupe']);
  });

  it('refuses a result that lands after the canvas has turned view-only', async () => {
    const fetchMock = vi.fn(async () => {
      useCanvasStore.setState({ readOnly: true } as never);
      return { ok: true, status: 200, json: async () => ({ elements: [rect('late')] }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(/view-only/i);
    expect(elements()).toHaveLength(0);
    expect(selected()).toEqual([]);
  });

  it('shows only the first warning and stays open longer because of it', async () => {
    stubFetch({
      elements: [rect('gen')],
      warnings: ['first warning', 'second warning'],
    });
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();
    await submit();
    await settle();

    expect(screen.getByText('first warning')).toBeInTheDocument();
    expect(screen.queryByText('second warning')).toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on the short timer and clears the prompt when there are no warnings', async () => {
    stubFetch({ elements: [rect('gen')] });
    const onClose = vi.fn();
    const { rerender } = render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();
    await submit();
    await settle();

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<AIGenerateModal isOpen={false} onClose={onClose} />);
    await settle();
    rerender(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();

    expect(screen.getByLabelText('Describe your diagram')).toHaveValue('');
  });

  it('prepares the success tick for its draw-in from the measured path length', async () => {
    stubFetch({ elements: [rect('gen')] });
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();

    const tick = document.querySelector('.t-success-check path') as SVGPathElement;
    expect(tick).not.toBeNull();
    expect(tick.style.strokeDasharray).toBe('43');
    expect(tick.style.strokeDashoffset).toBe('43');
  });
});

describe('AIGenerateModal error messages', () => {
  async function submitAndReadAlert(payload: unknown, status: number) {
    stubFetch(payload, { ok: false, status });
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();
    return screen.getByRole('alert').textContent ?? '';
  }

  it('uses the upstream message for the two codes the server defines', async () => {
    for (const code of ['AI_INCOMPLETE', 'CONTENT_BLOCKED']) {
      const text = await submitAndReadAlert({ code, error: `Reason for ${code}` }, 422);
      expect(text).toBe(`Reason for ${code}`);
      cleanup();
    }
  });

  it('names the origin rejection for a 403', async () => {
    expect(await submitAndReadAlert({}, 403)).toMatch(/not allowed from the current site/i);
  });

  it('rounds a rate-limit retry delay up to whole seconds', async () => {
    expect(await submitAndReadAlert({ retryAfter: 3.2 }, 429)).toMatch(/in 4 seconds/i);
  });

  it('clamps a sub-second rate-limit delay up to one second', async () => {
    expect(await submitAndReadAlert({ retryAfter: 0.4 }, 429)).toMatch(/in 1 seconds/i);
  });

  it('falls back to a generic rate-limit message with no usable retry hint', async () => {
    for (const payload of [{}, { retryAfter: 0 }, { retryAfter: 'soon' }]) {
      const text = await submitAndReadAlert(payload, 429);
      expect(text).toMatch(/temporarily rate-limited/i);
      expect(text).not.toMatch(/NaN|0 seconds/);
      cleanup();
    }
  });

  it('reports a 503 as a temporary outage rather than a bad prompt', async () => {
    expect(await submitAndReadAlert({}, 503)).toMatch(/temporarily unavailable/i);
  });

  it('trims an upstream error message and caps its length', async () => {
    const padded = `   ${'e'.repeat(400)}   `;
    const text = await submitAndReadAlert({ error: padded }, 400);
    expect(text).toBe('e'.repeat(300));
  });

  it('falls back to the generic failure when the body carries no usable message', async () => {
    expect(await submitAndReadAlert({ error: '   ' }, 500)).toMatch(/could not generate/i);
  });
});

describe('AIGenerateModal keyboard and focus', () => {
  it('wraps Tab from the last control back to the first', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    const last = screen.getByRole('button', { name: /^cancel$/i });
    last.focus();
    expect(document.activeElement).toBe(last);

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Tab', cancelable: true });
    });

    expect(notCancelled).toBe(false);
    expect(document.activeElement).toHaveAttribute('aria-label', 'Close AI diagram generator');
  });

  it('wraps Shift+Tab from the first control to the last', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    screen.getByRole('button', { name: 'Close AI diagram generator' }).focus();

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Tab', shiftKey: true, cancelable: true });
    });

    expect(notCancelled).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^cancel$/i }));
  });

  it('leaves Tab alone in the middle of the dialog', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    const textarea = screen.getByLabelText('Describe your diagram');
    textarea.focus();

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Tab', cancelable: true });
    });

    expect(notCancelled).toBe(true);
    expect(document.activeElement).toBe(textarea);
  });

  it('ignores a Tab when there is nothing focusable to wrap between', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    const focusables = dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    );
    expect(focusables.length).toBeGreaterThan(0);
    focusables.forEach(el => el.remove());

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Tab', cancelable: true });
    });

    expect(notCancelled).toBe(true);
    expect(screen.queryAllByRole('dialog')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('ignores a key it does not handle', async () => {
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();

    const textarea = screen.getByLabelText('Describe your diagram');
    textarea.focus();

    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(document, { key: 'Enter', cancelable: true });
    });

    expect(notCancelled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(textarea);
  });

  it('removes its keydown listener when the modal closes', async () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    unmount();

    const removed = removeSpy.mock.calls.filter(call => call[0] === 'keydown');
    expect(removed.length).toBeGreaterThanOrEqual(1);
  });

  it('moves focus into the dialog on open and hands it back on close', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    expect(document.activeElement).toBe(opener);

    const { unmount } = render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await act(async () => {
      vi.advanceTimersByTime(32);
    });
    await settle();

    expect(document.activeElement).toBe(screen.getByRole('dialog'));

    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

function dialogNode(): HTMLElement {
  return screen.getByRole('dialog');
}

describe('AIGenerateModal chrome', () => {
  it('fills the prompt from an example and clears the previous error', async () => {
    stubFetch({}, { ok: false, status: 400 });
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();
    await submit();
    await settle();
    expect(screen.getByRole('alert')).toBeInTheDocument();

    const example = /A decision tree for customer support/i;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: example }));
    });
    await settle();

    expect(screen.getByLabelText('Describe your diagram')).toHaveValue(
      'A decision tree for customer support'
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(generateButton()).toBeEnabled();
  });

  it('truncates a long example label rather than overflowing the row', async () => {
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    expect(
      screen.getByRole('button', { name: 'A system architecture diagram with front...' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'A decision tree for customer support' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'A system architecture diagram with frontend, backend, and database',
      })
    ).toBeNull();
  });

  it('gives the close button its hover feedback', async () => {
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();

    const close = screen.getByRole('button', { name: 'Close AI diagram generator' });
    fireEvent.mouseEnter(close);
    expect(close.style.color).toBe('rgb(26, 25, 23)');
    fireEvent.mouseLeave(close);
    expect(close.style.color).toBe('rgb(107, 104, 96)');

    await act(async () => {
      fireEvent.click(close);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when the dialog body itself is clicked', async () => {
    const onClose = vi.fn();
    render(<AIGenerateModal isOpen onClose={onClose} />);
    await settle();

    fireEvent.click(dialogNode());

    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders nothing while the exit animation has not started', async () => {
    mockVisible = false;
    const { container } = render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    expect(container).toBeEmptyDOMElement();
    expect(document.body.textContent).toBe('');
  });

  it('shows the store busy flag on mount if one was left set', async () => {
    seedStore({ aiGenerating: true });
    stubFetch({ elements: [rect('gen')] });
    render(<AIGenerateModal isOpen onClose={vi.fn()} />);
    await settle();

    expect(generateButton()).toBeDisabled();
    expect(generateButton()).toHaveAttribute('aria-busy', 'true');
  });
});
