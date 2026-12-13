import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ErrorState,
  InlineError,
  LoadingState,
  SuccessState,
  WarningBanner,
} from '@/components/ui/ErrorState';

afterEach(() => {
  cleanup();
});

function iconName(container: HTMLElement): string {
  const icon = container.querySelector('svg');
  if (!icon) throw new Error('no icon rendered');
  const name = icon
    .getAttribute('class')
    ?.split(' ')
    .find(c => c.startsWith('lucide-') && c !== 'lucide');
  if (!name) throw new Error(`icon has no lucide class: ${icon.getAttribute('class')}`);
  return name;
}

function actionRow(container: HTMLElement): HTMLElement | null {
  return container.querySelector('div.flex.items-center.gap-2.mt-3');
}

describe('ErrorState', () => {
  it('renders the loudest treatment by default when no variant is given', () => {
    const { container } = render(<ErrorState title="Title" message="Message" />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveAttribute('role', 'alert');
    expect(box).toHaveAttribute('aria-live', 'assertive');
    expect(box).toHaveClass('bg-[#FEF3F2]', 'border-[#FECACA]');
  });

  it.each([
    ['error', 'alert', 'assertive'],
    ['warning', 'status', 'polite'],
    ['info', 'status', 'polite'],
  ] as const)('announces a %s state as role=%s with aria-live=%s', (variant, role, live) => {
    const { container } = render(<ErrorState title="T" message="M" variant={variant} />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveAttribute('role', role);
    expect(box).toHaveAttribute('aria-live', live);
  });

  it.each([
    [
      'error',
      'bg-[#FEF3F2]',
      'border-[#FECACA]',
      'text-[#B42318]',
      'text-[#e03131]',
      'lucide-circle-alert',
    ],
    [
      'warning',
      'bg-[#FFFBEB]',
      'border-[#FED7AA]',
      'text-[#92400E]',
      'text-[#d97706]',
      'lucide-triangle-alert',
    ],
    ['info', 'bg-[#EFF6FF]', 'border-[#BFDBFE]', 'text-[#1E40AF]', 'text-[#3B82F6]', 'lucide-info'],
  ] as const)(
    'renders the %s palette on the box, the title, the message and the icon',
    (variant, bg, border, text, iconColor, icon) => {
      const { container } = render(<ErrorState title="T" message="M" variant={variant} />);
      const box = container.firstElementChild as HTMLElement;

      expect(box).toHaveClass(bg, border);
      expect(screen.getByText('T')).toHaveClass(text);
      expect(screen.getByText('M')).toHaveClass(text);
      expect(box.querySelector('svg')).toHaveClass(iconColor);
      expect(iconName(container)).toBe(icon);
    }
  );

  it('always renders the shared base classes and the error-message hook', () => {
    const { container } = render(<ErrorState title="T" message="M" />);

    expect(container.firstElementChild).toHaveClass('rounded-lg', 'border', 'p-4', 't-error-msg');
  });

  it('resolves a conflicting background in the caller favour', () => {
    const { container } = render(
      <ErrorState title="T" message="M" variant="warning" className="bg-red-500" />
    );
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveClass('bg-red-500');
    expect(box.className).not.toContain('bg-[#FFFBEB]');
    expect(box).toHaveClass('rounded-lg', 't-error-msg');
  });

  it('renders no action row when neither handler is given', () => {
    const { container } = render(<ErrorState title="T" message="M" />);

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(screen.queryByText('Dismiss')).toBeNull();
    expect(actionRow(container)).toBeNull();
  });

  it('renders the action row exactly once when a handler is given', () => {
    const { container } = render(<ErrorState title="T" message="M" onRetry={() => undefined} />);

    expect(container.querySelectorAll('div.flex.items-center.gap-2.mt-3')).toHaveLength(1);
  });

  it('renders only the retry button when only onRetry is given', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();

    render(<ErrorState title="T" message="M" onRetry={onRetry} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('Try again');
    await user.click(buttons[0]!);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('gives onDismiss two affordances, and both call the same handler', async () => {
    const onDismiss = vi.fn();
    const user = userEvent.setup();

    render(<ErrorState title="T" message="M" onDismiss={onDismiss} />);

    expect(screen.getAllByRole('button')).toHaveLength(2);
    const textButton = screen.getByText('Dismiss');
    const iconButton = screen.getByRole('button', { name: 'Dismiss notification' });

    expect(textButton.tagName).toBe('BUTTON');
    expect(textButton.querySelector('svg')).toBeNull();
    expect(iconButton.querySelector('svg')).not.toBeNull();
    expect(textButton).not.toBe(iconButton);

    await user.click(textButton);
    await user.click(iconButton);
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('renders both actions when both handlers are given, each wired to its own handler', async () => {
    const onRetry = vi.fn();
    const onDismiss = vi.fn();
    const user = userEvent.setup();

    render(<ErrorState title="T" message="M" onRetry={onRetry} onDismiss={onDismiss} />);

    expect(screen.getAllByRole('button')).toHaveLength(3);
    await user.click(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders the title as a heading and the message as a paragraph', () => {
    render(<ErrorState title="Could not load file" message="The server said no." />);

    const title = screen.getByRole('heading', { name: 'Could not load file' });
    expect(title.tagName).toBe('H4');
    expect(title).toHaveClass('text-[14px]', 'font-semibold', 'mb-1');
    expect(screen.getByText('The server said no.').tagName).toBe('P');
  });

  it('declares no button type on its actions, so they cannot submit a surrounding form', () => {
    render(
      <form onSubmit={e => e.preventDefault()}>
        <ErrorState title="T" message="M" onRetry={() => undefined} onDismiss={() => undefined} />
      </form>
    );

    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveAttribute('type', 'button');
    }
  });
});

describe('InlineError', () => {
  it('renders a node message with its interactive content intact', () => {
    render(
      <InlineError
        message={
          <>
            Verify your email. <a href="/resend">Resend verification</a>
          </>
        }
      />
    );

    const link = screen.getByRole('link', { name: 'Resend verification' });
    expect(link).toHaveAttribute('href', '/resend');
    expect(link.closest('p')).toHaveTextContent('Verify your email.');
  });

  it('renders a plain string message', () => {
    render(<InlineError message="Something went wrong" />);

    expect(screen.getByText('Something went wrong').tagName).toBe('P');
  });

  it('is always an assertive alert, with the error hook and palette', () => {
    render(<InlineError message="M" />);

    const box = screen.getByRole('alert');
    expect(box).toHaveClass('t-error-msg');
    expect(box).toHaveClass('bg-[#FEF3F2]', 'border-[#FECACA]', 'rounded-md');
    expect(box.querySelector('svg')).toHaveClass('text-[#e03131]', 'w-4', 'h-4');
    expect(iconName(screen.getByRole('alert').ownerDocument.body)).toBe('lucide-circle-alert');
  });

  it('renders no retry button without an onRetry', () => {
    render(<InlineError message="M" />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('wires the retry button to onRetry and merges the caller class', async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();

    render(<InlineError message="M" onRetry={onRetry} className="bg-blue-500" />);

    const button = screen.getByRole('button', { name: 'Retry' });
    expect(button).toHaveAttribute('type', 'button');
    await user.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
    const box = screen.getByRole('alert');
    expect(box).toHaveClass('bg-blue-500');
    expect(box.className).not.toContain('bg-[#FEF3F2]');
  });
});

describe('SuccessState', () => {
  it('is a polite status with its own green palette', () => {
    const { container } = render(<SuccessState title="Saved" />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveAttribute('aria-live', 'polite');
    expect(box).toHaveClass('bg-[#F0FDF4]', 'border-[#BBF7D0]', 'rounded-lg', 'p-4');
    expect(screen.getByText('Saved')).toHaveClass('text-[#065F46]');
    expect(box.querySelector('svg')).toHaveClass('text-[#059669]', 'w-5', 'h-5');
    expect(iconName(container)).toBe('lucide-circle-check-big');
  });

  it('omits the message paragraph when no message is given', () => {
    render(<SuccessState title="Saved" />);

    expect(screen.getByText('Saved').tagName).toBe('H4');
    expect(screen.getByRole('status').querySelectorAll('p')).toHaveLength(0);
  });

  it('renders the message when one is given', () => {
    render(<SuccessState title="Saved" message="Your file is on disk." />);

    expect(screen.getByText('Your file is on disk.').tagName).toBe('P');
  });

  it('renders no paragraph for an empty message, not an empty one', () => {
    render(<SuccessState title="Saved" message="" />);

    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(screen.getByRole('status').querySelectorAll('p')).toHaveLength(0);
  });

  it('renders no dismiss button without onDismiss', () => {
    render(<SuccessState title="Saved" />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('wires the labelled dismiss button to onDismiss and merges the caller class', async () => {
    const onDismiss = vi.fn();
    const user = userEvent.setup();

    const { container } = render(
      <SuccessState title="Saved" className="bg-white" onDismiss={onDismiss} />
    );

    const button = screen.getByRole('button', { name: 'Dismiss success notification' });
    expect(button).toHaveAttribute('type', 'button');
    await user.click(button);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    const box = container.firstElementChild as HTMLElement;
    expect(box).toHaveClass('bg-white');
    expect(box.className).not.toContain('bg-[#F0FDF4]');
  });
});

describe('WarningBanner', () => {
  it('is a polite status with its own amber palette', () => {
    const { container } = render(<WarningBanner message="Storage is almost full" />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveAttribute('aria-live', 'polite');
    expect(box).toHaveClass('bg-[#FFFBEB]', 'border-[#FED7AA]', 'rounded-md');
    expect(screen.getByText('Storage is almost full')).toHaveClass('text-[#92400E]');
    expect(box.querySelector('svg')).toHaveClass('text-[#d97706]');
    expect(iconName(container)).toBe('lucide-triangle-alert');
  });

  it('renders the action label and wires it to action.onClick', async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();

    render(<WarningBanner message="M" action={{ label: 'Upgrade plan', onClick }} />);

    const button = screen.getByRole('button', { name: 'Upgrade plan' });
    expect(button).toHaveAttribute('type', 'button');
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders no action button without an action', () => {
    render(<WarningBanner message="M" />);

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders both actions when both are given, each wired to its own handler', async () => {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    const user = userEvent.setup();

    render(
      <WarningBanner
        message="M"
        action={{ label: 'Upgrade plan', onClick }}
        onDismiss={onDismiss}
      />
    );

    expect(screen.getAllByRole('button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Dismiss warning' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('merges the caller class in the caller favour', () => {
    const { container } = render(<WarningBanner message="M" className="bg-red-500" />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveClass('bg-red-500');
    expect(box.className).not.toContain('bg-[#FFFBEB]');
  });
});

describe('LoadingState', () => {
  it('defaults its message to Loading...', () => {
    render(<LoadingState />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('renders a supplied message instead of the default', () => {
    render(<LoadingState message="Loading your canvas..." />);

    expect(screen.getByText('Loading your canvas...')).toBeInTheDocument();
    expect(screen.queryByText('Loading...')).toBeNull();
  });

  it('marks itself busy and hides the spinner from assistive tech', () => {
    const { container } = render(<LoadingState />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveAttribute('role', 'status');
    expect(box).toHaveAttribute('aria-live', 'polite');
    expect(box).toHaveAttribute('aria-busy', 'true');
    const spinner = box.querySelector('[aria-hidden="true"]');
    expect(spinner).not.toBeNull();
    expect(spinner).toHaveClass('animate-spin', 'border-[#3B82F6]');
  });

  it('merges the caller class', () => {
    const { container } = render(<LoadingState className="py-10" />);
    const box = container.firstElementChild as HTMLElement;

    expect(box).toHaveClass('py-10');
    expect(box).toHaveClass('flex', 'items-center', 'justify-center');
  });
});
