import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readTransitionProperties(selector: string): string[] {
  const css = readFileSync(resolve(process.cwd(), 'app/globals.css'), 'utf8');
  const rule = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  if (!rule) throw new Error(`No ${selector} rule in globals.css`);
  const declaration = /transition-property:\s*([^;]+);/.exec(rule[1] ?? '');
  if (!declaration) throw new Error(`${selector} declares no transition-property`);
  return (declaration[1] ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean);
}
import * as TabsPrimitive from '@radix-ui/react-tabs';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

afterEach(() => {
  cleanup();
});

type ListSlot = React.ComponentProps<typeof TabsList>;
type TriggerSlot = Omit<React.ComponentProps<typeof TabsTrigger>, 'value'>;
type ContentSlot = Omit<React.ComponentProps<typeof TabsContent>, 'value'>;

function renderTabs(
  listProps: ListSlot = {},
  triggerProps: TriggerSlot = {},
  contentProps: ContentSlot = {}
) {
  return render(
    <Tabs defaultValue="a">
      <TabsList data-testid="list" {...listProps}>
        <TabsTrigger {...triggerProps} value="a" data-testid="trigger" />
      </TabsList>
      <TabsContent {...contentProps} value="a" data-testid="content">
        panel
      </TabsContent>
    </Tabs>
  );
}

describe('Tabs', () => {
  it('is the Radix root, so its own props reach the primitive', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();

    render(
      <Tabs defaultValue="b" onValueChange={onValueChange} data-testid="root">
        <TabsList>
          <TabsTrigger value="a" data-testid="trigger-a">
            A
          </TabsTrigger>
          <TabsTrigger value="b" data-testid="trigger-b">
            B
          </TabsTrigger>
        </TabsList>
        <TabsContent value="a" data-testid="content-a">
          Panel A
        </TabsContent>
        <TabsContent value="b" data-testid="content-b">
          Panel B
        </TabsContent>
      </Tabs>
    );

    expect(screen.getByTestId('trigger-b')).toHaveAttribute('data-state', 'active');
    expect(screen.getByTestId('trigger-a')).toHaveAttribute('data-state', 'inactive');
    expect(screen.getByTestId('content-b')).toBeVisible();
    expect(screen.getByTestId('content-a')).not.toBeVisible();
    expect(onValueChange).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('trigger-a'));
    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange.mock.calls[0]![0]).toBe('a');
  });

  it('moves between values when left uncontrolled', async () => {
    const user = userEvent.setup();

    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a" data-testid="trigger-a">
            A
          </TabsTrigger>
          <TabsTrigger value="b" data-testid="trigger-b">
            B
          </TabsTrigger>
        </TabsList>
        <TabsContent value="a" data-testid="content-a">
          Panel A
        </TabsContent>
        <TabsContent value="b" data-testid="content-b">
          Panel B
        </TabsContent>
      </Tabs>
    );

    expect(screen.getByTestId('trigger-a')).toHaveAttribute('data-state', 'active');

    await user.click(screen.getByTestId('trigger-b'));

    expect(screen.getByTestId('trigger-b')).toHaveAttribute('data-state', 'active');
    expect(screen.getByTestId('content-b')).toBeVisible();
  });
});

describe('TabsList', () => {
  it('declares its base layout when no className is given', () => {
    renderTabs();

    expect(screen.getByTestId('list')).toHaveClass(
      'inline-flex',
      'h-9',
      'items-center',
      'justify-center',
      'rounded-lg',
      'bg-muted',
      'p-1',
      'text-muted-foreground'
    );
  });

  it('resolves conflicting size, padding and colour classes in the caller favour', () => {
    renderTabs({ className: 'h-16 p-4 bg-red-500' });

    const list = screen.getByTestId('list');
    expect(list).toHaveClass('h-16', 'p-4', 'bg-red-500');
    expect(list.className).not.toContain('h-9');
    expect(list.className).not.toContain('p-1');
    expect(list.className).not.toContain('bg-muted');
    expect(list).toHaveClass('inline-flex', 'items-center', 'rounded-lg');
  });

  it('appends the caller classes after the base ones', () => {
    renderTabs({ className: 'w-full' });

    const list = screen.getByTestId('list');
    expect(list.className.indexOf('w-full')).toBeGreaterThan(list.className.indexOf('inline-flex'));
  });

  it('forwards its ref and extra props to the list element', () => {
    const nodes: HTMLElement[] = [];

    renderTabs({
      id: 'tab-list',
      ref: (node: HTMLElement | null) => {
        if (node) nodes.push(node);
      },
    });

    const list = screen.getByTestId('list');
    expect(list).toHaveAttribute('id', 'tab-list');
    expect(nodes).toEqual([list]);
    expect(nodes[0]).toHaveAttribute('role', 'tablist');
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(TabsList.displayName).toBe(TabsPrimitive.List.displayName);
  });
});

describe('TabsTrigger', () => {
  it('declares its base typography and state selectors when no className is given', () => {
    renderTabs();

    const trigger = screen.getByTestId('trigger');
    for (const cls of [
      'inline-flex',
      'items-center',
      'justify-center',
      'whitespace-nowrap',
      'rounded-md',
      'px-3',
      'py-1',
      'text-sm',
      'font-medium',
      'ring-offset-background',
      't-theme',
      'focus-visible:outline-none',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
      'focus-visible:ring-offset-2',
      'disabled:pointer-events-none',
      'disabled:opacity-50',
      'data-[state=active]:bg-background',
      'data-[state=active]:text-foreground',
      'data-[state=active]:shadow',
    ]) {
      expect(trigger.className).toContain(cls);
    }
  });

  it('transitions every property its own state classes vary', () => {
    const properties = readTransitionProperties('.t-theme');

    expect(properties).toEqual(
      expect.arrayContaining(['background-color', 'color', 'box-shadow', 'opacity'])
    );
    for (const property of ['width', 'height', 'padding', 'margin', 'font-size']) {
      expect(properties).not.toContain(property);
    }
  });

  it('pairs the active-state selectors with the state Radix supplies', () => {
    renderTabs();

    const trigger = screen.getByTestId('trigger');
    expect(trigger).toHaveAttribute('data-state', 'active');
    expect(trigger).toHaveAttribute('aria-selected', 'true');
  });

  it('resolves conflicting padding and text size in the caller favour', () => {
    renderTabs({}, { className: 'px-6 py-3 text-base bg-red-500' });

    const trigger = screen.getByTestId('trigger');
    expect(trigger).toHaveClass('px-6', 'py-3', 'text-base', 'bg-red-500');
    expect(trigger.className).not.toContain('px-3');
    expect(trigger.className).not.toContain('py-1');
    expect(trigger.className).not.toContain('text-sm');
    expect(trigger).toHaveClass('font-medium', 'whitespace-nowrap', 'rounded-md');
  });

  it('forwards its ref and extra props to the trigger button', () => {
    const nodes: HTMLButtonElement[] = [];

    renderTabs(
      {},
      {
        id: 'tab-trigger-a',
        ref: (node: HTMLButtonElement | null) => {
          if (node) nodes.push(node);
        },
      }
    );

    const trigger = screen.getByTestId('trigger');
    expect(trigger.tagName).toBe('BUTTON');
    expect(trigger).toHaveAttribute('id', 'tab-trigger-a');
    expect(nodes).toEqual([trigger]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(TabsTrigger.displayName).toBe(TabsPrimitive.Trigger.displayName);
  });
});

describe('TabsContent', () => {
  it('declares its base offset and focus ring when no className is given', () => {
    renderTabs();

    const content = screen.getByTestId('content');
    expect(content).toHaveClass(
      'mt-2',
      'ring-offset-background',
      'focus-visible:outline-none',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
      'focus-visible:ring-offset-2'
    );
  });

  it('resolves conflicting margin in the caller favour', () => {
    renderTabs({}, {}, { className: 'mt-8' });

    const content = screen.getByTestId('content');
    expect(content).toHaveClass('mt-8');
    expect(content.className).not.toContain('mt-2');
    expect(content).toHaveClass('ring-offset-background');
  });

  it('forwards its ref and extra props to the panel', () => {
    const nodes: HTMLDivElement[] = [];

    renderTabs(
      {},
      {},
      {
        id: 'tab-panel-a',
        ref: (node: HTMLDivElement | null) => {
          if (node) nodes.push(node);
        },
      }
    );

    const content = screen.getByTestId('content');
    expect(content).toHaveAttribute('id', 'tab-panel-a');
    expect(content).toHaveTextContent('panel');
    expect(nodes).toEqual([content]);
  });

  it('takes its displayName from the Radix primitive', () => {
    expect(TabsContent.displayName).toBe(TabsPrimitive.Content.displayName);
  });
});
