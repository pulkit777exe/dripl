import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';
import { TransformationPanel } from '@/components/canvas/TransformationPanel';

function element(extra: Partial<DriplElement> = {}): DriplElement {
  return {
    id: 'el-1',
    type: 'rectangle',
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    strokeColor: '#000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    roughness: 1,
    ...extra,
  } as unknown as DriplElement;
}

interface Handlers {
  onUpdateElement: Mock<(element: DriplElement) => void>;
  onDeleteElement: Mock<(elementId: string) => void>;
  onDuplicateElement: Mock<(element: DriplElement) => void>;
}

function setup(selected: DriplElement | null) {
  const handlers: Handlers = {
    onUpdateElement: vi.fn<(element: DriplElement) => void>(),
    onDeleteElement: vi.fn<(elementId: string) => void>(),
    onDuplicateElement: vi.fn<(element: DriplElement) => void>(),
  };
  const view = render(
    <TransformationPanel
      selectedElement={selected}
      onUpdateElement={handlers.onUpdateElement}
      onDeleteElement={handlers.onDeleteElement}
      onDuplicateElement={handlers.onDuplicateElement}
    />
  );
  return { ...view, ...handlers };
}

function numberInputs(root: HTMLElement): HTMLInputElement[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>('input[type="number"]'));
}

function linkInput(root: HTMLElement): HTMLInputElement {
  return root.querySelector<HTMLInputElement>('input[type="url"]')!;
}

function flipButton(root: HTMLElement, icon: 'arrow-left-right' | 'arrow-up-down'): HTMLElement {
  const svg = root.querySelector(`[class*="lucide-${icon}"]`);
  if (!svg) throw new Error(`no ${icon} icon rendered`);
  return svg.closest('button')!;
}

function byText(root: HTMLElement, label: string): HTMLElement {
  const match = Array.from(root.querySelectorAll('button')).find(
    b => b.textContent?.trim() === label
  );
  if (!match) throw new Error(`no button labelled ${label}`);
  return match;
}

function updated(handlers: Handlers): DriplElement {
  if (handlers.onUpdateElement.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one onUpdateElement call, got ${handlers.onUpdateElement.mock.calls.length}`
    );
  }
  return handlers.onUpdateElement.mock.calls[0]![0] as DriplElement;
}

let openSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  openSpy.mockRestore();
  vi.clearAllMocks();
});

describe('TransformationPanel with nothing selected', () => {
  it('renders nothing at all, so no control can act on an empty set', () => {
    const { container } = setup(null);

    expect(container).toBeEmptyDOMElement();
    expect(container.querySelectorAll('input')).toHaveLength(0);
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('calls no callback on mount', () => {
    const handlers = setup(element());

    expect(handlers.onUpdateElement).not.toHaveBeenCalled();
    expect(handlers.onDeleteElement).not.toHaveBeenCalled();
    expect(handlers.onDuplicateElement).not.toHaveBeenCalled();
  });
});

describe('TransformationPanel numeric fields', () => {
  it('writes the new X and carries every other field through unchanged', () => {
    const handlers = setup(element({ rotation: 30, opacity: 0.5 }));

    fireEvent.change(numberInputs(handlers.container)[0]!, { target: { value: '42' } });

    const next = updated(handlers);
    expect(next.x).toBe(42);
    expect(next).toMatchObject({
      id: 'el-1',
      type: 'rectangle',
      y: 20,
      width: 100,
      height: 50,
      strokeColor: '#000',
      opacity: 0.5,
      rotation: 30,
    });
    expect(handlers.onDeleteElement).not.toHaveBeenCalled();
    expect(handlers.onDuplicateElement).not.toHaveBeenCalled();
  });

  it('rounds the displayed position so a fractional element is not shown as a decimal', () => {
    const handlers = setup(element({ x: 10.6, y: 20.4 }));

    const [x, y] = numberInputs(handlers.container);
    expect(x!.value).toBe('11');
    expect(y!.value).toBe('20');
  });

  it('writes 0 — not NaN — when a numeric field is cleared', () => {
    const handlers = setup(element({ x: 10, y: 20 }));

    fireEvent.change(numberInputs(handlers.container)[0]!, { target: { value: '' } });

    const next = updated(handlers);
    expect(Number.isNaN(next.x)).toBe(false);
    expect(next.x).toBe(0);
    expect(next.y).toBe(20);
  });

  it('keeps the size minimum in the markup only, not in what it writes', () => {
    const handlers = setup(element({ width: 100, height: 50 }));

    const [, , w, h] = numberInputs(handlers.container);
    expect(w!.getAttribute('min')).toBe('1');
    expect(h!.getAttribute('min')).toBe('1');

    fireEvent.change(w!, { target: { value: '0' } });
    expect(updated(handlers).width).toBe(0);
  });

  it('writes Y, W and H through the same single-key path', () => {
    const cases: { index: number; value: string; key: 'y' | 'width' | 'height' }[] = [
      { index: 1, value: '77', key: 'y' },
      { index: 2, value: '321', key: 'width' },
      { index: 3, value: '123', key: 'height' },
    ];

    for (const { index, value, key } of cases) {
      const handlers = setup(element());
      fireEvent.change(numberInputs(handlers.container)[index]!, { target: { value } });

      const next = updated(handlers);
      expect(next[key]).toBe(Number(value));
      expect(next.x).toBe(10);
      expect(next.y).toBe(key === 'y' ? Number(value) : 20);
      expect(next.width).toBe(key === 'width' ? Number(value) : 100);
      expect(next.height).toBe(key === 'height' ? Number(value) : 50);
    }
  });

  it('toggles the vertical flip between -1 and 1', () => {
    const handlers = setup(element({ flipVertical: -1 }));

    fireEvent.click(flipButton(handlers.container, 'arrow-up-down'));

    expect(updated(handlers).flipVertical).toBe(1);
  });

  it('writes rotation typed into the rotation field', () => {
    const handlers = setup(element({ rotation: 10 }));

    fireEvent.change(numberInputs(handlers.container)[4]!, { target: { value: '123' } });

    expect(updated(handlers).rotation).toBe(123);
  });
});

describe('TransformationPanel rotate and flip', () => {
  it('rotates by 45 degrees at a time, accumulating from zero', () => {
    const handlers = setup(element());

    fireEvent.click(handlers.container.querySelector('[title="Rotate 45 degrees"]')!);
    expect(updated(handlers).rotation).toBe(45);

    const next = element({ rotation: 45 });
    const second = setup(next);
    fireEvent.click(second.container.querySelector('[title="Rotate 45 degrees"]')!);
    expect(updated(second).rotation).toBe(90);
  });

  it('accumulates onto an existing rotation rather than resetting it', () => {
    const handlers = setup(element({ rotation: 30 }));

    fireEvent.click(handlers.container.querySelector('[title="Rotate 45 degrees"]')!);

    expect(updated(handlers).rotation).toBe(75);
  });

  it('does not wrap rotation at 360', () => {
    const handlers = setup(element({ rotation: 350 }));

    fireEvent.click(handlers.container.querySelector('[title="Rotate 45 degrees"]')!);

    expect(updated(handlers).rotation).toBe(395);
  });

  it('toggles the horizontal flip between 1 and -1', () => {
    const handlers = setup(element());

    fireEvent.click(flipButton(handlers.container, 'arrow-left-right'));
    expect(updated(handlers).flipHorizontal).toBe(-1);

    const second = setup(element({ flipHorizontal: -1 }));
    fireEvent.click(flipButton(second.container, 'arrow-left-right'));
    expect(updated(second).flipHorizontal).toBe(1);
  });

  it('toggles the vertical flip without disturbing the horizontal one', () => {
    const handlers = setup(element({ flipHorizontal: -1 }));

    fireEvent.click(flipButton(handlers.container, 'arrow-up-down'));

    const next = updated(handlers);
    expect(next.flipVertical).toBe(-1);
    expect(next.flipHorizontal).toBe(-1);
  });

  it('leaves the horizontal flip alone when the vertical one is pressed', () => {
    const handlers = setup(element());

    fireEvent.click(flipButton(handlers.container, 'arrow-up-down'));

    expect(updated(handlers).flipHorizontal).toBeUndefined();
  });
});

describe('TransformationPanel lock', () => {
  it('locks an unlocked element', () => {
    const handlers = setup(element());

    fireEvent.click(byText(handlers.container, 'Lock'));

    expect(updated(handlers).locked).toBe(true);
  });

  it('unlocks a locked element', () => {
    const handlers = setup(element({ locked: true }));

    fireEvent.click(byText(handlers.container, 'Lock'));

    expect(updated(handlers).locked).toBe(false);
  });

  it('does not touch the other element fields when locking', () => {
    const handlers = setup(element({ link: 'https://example.com' }));

    fireEvent.click(byText(handlers.container, 'Lock'));

    expect(updated(handlers).link).toBe('https://example.com');
  });
});

describe('TransformationPanel delete and duplicate', () => {
  it('deletes by element id and writes nothing', () => {
    const handlers = setup(element({ rotation: 45 }));

    fireEvent.click(byText(handlers.container, 'Delete'));

    expect(handlers.onDeleteElement).toHaveBeenCalledTimes(1);
    expect(handlers.onDeleteElement).toHaveBeenCalledWith('el-1');
    expect(handlers.onUpdateElement).not.toHaveBeenCalled();
    expect(handlers.onDuplicateElement).not.toHaveBeenCalled();
  });

  it('duplicates the element itself, not just its id', () => {
    const source = element({ rotation: 45, link: 'https://example.com' });
    const handlers = setup(source);

    fireEvent.click(byText(handlers.container, 'Duplicate'));

    expect(handlers.onDuplicateElement).toHaveBeenCalledTimes(1);
    expect(handlers.onDuplicateElement).toHaveBeenCalledWith(source);
    expect(handlers.onUpdateElement).not.toHaveBeenCalled();
    expect(handlers.onDeleteElement).not.toHaveBeenCalled();
  });

  it('acts on the selected element id when the selection changes', () => {
    const handlers = setup(element());
    handlers.rerender(
      <TransformationPanel
        selectedElement={element({ id: 'el-2' })}
        onUpdateElement={handlers.onUpdateElement}
        onDeleteElement={handlers.onDeleteElement}
        onDuplicateElement={handlers.onDuplicateElement}
      />
    );

    fireEvent.click(byText(handlers.container, 'Delete'));

    expect(handlers.onDeleteElement).toHaveBeenCalledWith('el-2');
  });
});

describe('TransformationPanel link editor', () => {
  it('prefixes a bare domain with https when the field is committed', () => {
    const handlers = setup(element());

    fireEvent.change(linkInput(handlers.container), { target: { value: 'example.com' } });
    fireEvent.focusOut(linkInput(handlers.container));

    expect(updated(handlers).link).toBe('https://example.com');
  });

  it('commits on Enter as well as on blur', () => {
    const handlers = setup(element());
    const input = linkInput(handlers.container);

    fireEvent.change(input, { target: { value: 'https://example.com' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(updated(handlers).link).toBe('https://example.com');
  });

  it('writes nothing when the committed link is unchanged', () => {
    const handlers = setup(element({ link: 'https://example.com' }));
    const input = linkInput(handlers.container);

    expect(input.value).toBe('https://example.com');
    fireEvent.focusOut(input);

    expect(handlers.onUpdateElement).not.toHaveBeenCalled();
  });

  it('removes the link when the field is cleared', () => {
    const handlers = setup(element({ link: 'https://example.com' }));
    const input = linkInput(handlers.container);

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.focusOut(input);

    const next = updated(handlers);
    expect(next.link).toBeUndefined();
    expect('link' in next && next.link === '').toBe(false);
  });

  it('discards the in-progress draft when the selection changes', () => {
    const handlers = setup(element({ id: 'el-1' }));
    fireEvent.change(linkInput(handlers.container), { target: { value: 'https://typed.com' } });
    expect(linkInput(handlers.container).value).toBe('https://typed.com');

    handlers.rerender(
      <TransformationPanel
        selectedElement={element({ id: 'el-2', link: 'https://original.com' })}
        onUpdateElement={handlers.onUpdateElement}
        onDeleteElement={handlers.onDeleteElement}
        onDuplicateElement={handlers.onDuplicateElement}
      />
    );

    expect(linkInput(handlers.container).value).toBe('https://original.com');
  });

  it('keeps the draft when the same element is re-rendered', () => {
    const handlers = setup(element({ id: 'el-1' }));
    fireEvent.change(linkInput(handlers.container), { target: { value: 'https://typed.com' } });

    handlers.rerender(
      <TransformationPanel
        selectedElement={element({ id: 'el-1' })}
        onUpdateElement={handlers.onUpdateElement}
        onDeleteElement={handlers.onDeleteElement}
        onDuplicateElement={handlers.onDuplicateElement}
      />
    );

    expect(linkInput(handlers.container).value).toBe('https://typed.com');
  });

  it('opens a safe link in a new tab with the opener locked down', () => {
    const handlers = setup(element({ link: 'https://example.com' }));

    fireEvent.click(screen_openButton(handlers.container));

    expect(window.open).toHaveBeenCalledWith(
      'https://example.com',
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('keeps an unsafe scheme on the element but refuses to open it', () => {
    const handlers = setup(element({ link: 'javascript:alert(1)' }));

    const openButton = screen_openButton(handlers.container);
    expect(openButton).toBeDisabled();
    expect(handlers.container.textContent).toMatch(/Only http\(s\) links are kept on export/i);

    fireEvent.click(openButton);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens the committed link, never an unsafe draft typed over it', () => {
    const handlers = setup(element({ link: 'https://example.com' }));
    const input = linkInput(handlers.container);
    fireEvent.change(input, { target: { value: 'javascript:alert(1)' } });

    expect(screen_openButton(handlers.container)).toBeDisabled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens the typed draft when it is safe, and only then', () => {
    const handlers = setup(element({ link: 'https://example.com' }));
    const input = linkInput(handlers.container);
    fireEvent.change(input, { target: { value: 'https://typed.com' } });

    const openButton = screen_openButton(handlers.container);
    expect(openButton).toBeEnabled();
    fireEvent.click(openButton);

    expect(window.open).toHaveBeenCalledWith('https://typed.com', '_blank', 'noopener,noreferrer');
  });

  it('disables Open outright when the element carries an unsafe committed link', () => {
    const handlers = setup(element({ link: 'javascript:alert(1)' }));

    const openButton = screen_openButton(handlers.container);
    expect(openButton).toBeDisabled();
    expect(openButton).toHaveAttribute('title', 'Only http(s) links can be opened');

    fireEvent.click(openButton);
    expect(window.open).not.toHaveBeenCalled();
  });

  it('does not commit the link for a key other than Enter', () => {
    const handlers = setup(element());
    const input = linkInput(handlers.container);

    fireEvent.change(input, { target: { value: 'https://example.com' } });
    fireEvent.keyDown(input, { key: 'a' });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(handlers.onUpdateElement).not.toHaveBeenCalled();
    expect(input.value).toBe('https://example.com');
  });

  it('hides the open and remove controls entirely when there is no link', () => {
    const handlers = setup(element());

    expect(handlers.container.querySelector<HTMLElement>('[aria-label="Open link"]')).toBeNull();
    expect(handlers.container.querySelector('[aria-label="Remove link"]')).toBeNull();
    expect(handlers.container.textContent).not.toMatch(/Only http\(s\)/i);
  });

  it('removes the link and drops the draft in one action', () => {
    const handlers = setup(element({ link: 'https://example.com' }));
    const input = linkInput(handlers.container);
    fireEvent.change(input, { target: { value: 'https://typed.com' } });

    fireEvent.click(handlers.container.querySelector('[aria-label="Remove link"]')!);

    expect(updated(handlers).link).toBeUndefined();
    expect(linkInput(handlers.container).value).toBe('https://example.com');
  });
});

function screen_openButton(root: HTMLElement): HTMLElement {
  const match = root.querySelector<HTMLElement>('[aria-label="Open link"]');
  if (!match) throw new Error('no Open link control rendered');
  return match;
}

describe('TransformationPanel rendering', () => {
  it('shows no warning for an empty link field', () => {
    const handlers = setup(element());

    expect(handlers.container.textContent).not.toMatch(/Only http\(s\)/i);
  });

  it('marks an active flip and an active lock in its own styling', () => {
    const ACTIVE = 'bg-accent text-accent-foreground';
    const off = setup(element());
    const on = setup(element({ flipHorizontal: -1, locked: true }));

    expect(flipButton(off.container, 'arrow-left-right').className).not.toContain(ACTIVE);
    expect(flipButton(on.container, 'arrow-left-right').className).toContain(ACTIVE);
    expect(byText(off.container, 'Lock').className).not.toContain(ACTIVE);
    expect(byText(on.container, 'Lock').className).toContain(ACTIVE);
  });
});
