import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CanvasModal } from '@/components/canvas/CanvasModal';

describe('CanvasModal', () => {
  it('contains programmatic focus and restores the opener on dismissal', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = render(
      <CanvasModal ariaLabel="Test dialog">
        <input aria-label="Name" data-autofocus />
      </CanvasModal>
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input).toHaveFocus();
    opener.focus();
    expect(input).toHaveFocus();
    view.unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('routes Escape to the topmost dialog and restores the underlying dialog focus', () => {
    const onFirstClose = vi.fn();
    const onSecondClose = vi.fn();
    const renderStack = (nested: boolean) => (
      <>
        <CanvasModal ariaLabel="First" onClose={onFirstClose}>
          <button data-autofocus type="button">
            First action
          </button>
        </CanvasModal>
        {nested && (
          <CanvasModal ariaLabel="Second" onClose={onSecondClose}>
            <button data-autofocus type="button">
              Second action
            </button>
          </CanvasModal>
        )}
      </>
    );
    const view = render(renderStack(false));
    const action = screen.getByRole('button', { name: 'First action' });
    expect(action).toHaveFocus();
    view.rerender(renderStack(true));
    expect(screen.queryByRole('dialog', { name: 'First' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Second action' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape', cancelable: true });
    expect(onSecondClose).toHaveBeenCalledTimes(1);
    expect(onFirstClose).not.toHaveBeenCalled();
    view.rerender(renderStack(false));
    expect(action).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape', cancelable: true });
    expect(onFirstClose).toHaveBeenCalledTimes(1);
  });
});
