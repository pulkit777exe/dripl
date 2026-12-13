import { describe, expect, it, vi } from 'vitest';
import { buildCommands, type Command, type CommandContext } from '@/lib/commands';
import type { ActiveTool } from '@/lib/store';

function context(over: Partial<CommandContext> = {}): CommandContext {
  return {
    theme: 'light',
    setTheme: vi.fn<(theme: 'light' | 'dark') => void>(),
    zoom: 1,
    setZoom: vi.fn<(zoom: number) => void>(),
    undo: vi.fn<() => void>(),
    redo: vi.fn<() => void>(),
    setActiveTool: vi.fn<(tool: ActiveTool) => void>(),
    gridEnabled: false,
    setGridEnabled: vi.fn<(enabled: boolean) => void>(),
    copyElementStyle: vi.fn<() => boolean>(),
    pasteElementStyle: vi.fn<() => boolean>(),
    ...over,
  };
}

const byId = (ctx: CommandContext): Map<string, Command> =>
  new Map(buildCommands(ctx).map(command => [command.id, command] as const));

function perform(ctx: CommandContext, id: string): void {
  const command = byId(ctx).get(id);
  if (!command) throw new Error(`no command with id ${id}`);
  command.perform();
}

const toolRows = [
  ['tool-select', 'select'],
  ['tool-hand', 'hand'],
  ['tool-rectangle', 'rectangle'],
  ['tool-diamond', 'diamond'],
  ['tool-ellipse', 'ellipse'],
  ['tool-arrow', 'arrow'],
  ['tool-line', 'line'],
  ['tool-freedraw', 'freedraw'],
  ['tool-text', 'text'],
  ['tool-image', 'image'],
  ['tool-frame', 'frame'],
  ['tool-embed', 'embed'],
  ['tool-eraser', 'eraser'],
] as const;

describe('buildCommands — tool rows activate their own tool', () => {
  it.each(toolRows)('%s -> setActiveTool(%s)', (id, tool) => {
    const ctx = context();
    perform(ctx, id);
    expect(ctx.setActiveTool).toHaveBeenCalledTimes(1);
    expect(ctx.setActiveTool).toHaveBeenCalledWith(tool);
  });

  it('covers every tool the store can hold, so no row is left untested', () => {
    const tools = new Set(toolRows.map(([, tool]) => tool));
    expect(tools.size).toBe(toolRows.length);
    expect(
      buildCommands(context())
        .filter(c => c.category === 'tools')
        .map(c => c.id)
    ).toEqual(toolRows.map(([id]) => id));
  });
});

describe('buildCommands — zoom rows', () => {
  it('zoom-in multiplies by 1.2 and clamps at 20', () => {
    const ctx = context({ zoom: 2 });
    perform(ctx, 'zoom-in');
    expect(ctx.setZoom).toHaveBeenCalledTimes(1);
    expect(ctx.setZoom).toHaveBeenCalledWith(2 * 1.2);
  });

  it('zoom-in clamps instead of exceeding the ceiling', () => {
    const ctx = context({ zoom: 19 });
    perform(ctx, 'zoom-in');
    expect(ctx.setZoom).toHaveBeenCalledWith(20);
  });

  it('zoom-out divides by 1.2', () => {
    const ctx = context({ zoom: 6 });
    perform(ctx, 'zoom-out');
    expect(ctx.setZoom).toHaveBeenCalledTimes(1);
    expect(ctx.setZoom).toHaveBeenCalledWith(6 / 1.2);
  });

  it('zoom-out clamps instead of falling below the floor', () => {
    const ctx = context({ zoom: 0.11 });
    perform(ctx, 'zoom-out');
    expect(ctx.setZoom).toHaveBeenCalledWith(0.1);
  });

  it('reset-zoom sets exactly 1 regardless of the current zoom', () => {
    const ctx = context({ zoom: 13.5 });
    perform(ctx, 'reset-zoom');
    expect(ctx.setZoom).toHaveBeenCalledTimes(1);
    expect(ctx.setZoom).toHaveBeenCalledWith(1);
  });
});

describe('buildCommands — history and style rows', () => {
  it('undo calls undo only', () => {
    const ctx = context();
    perform(ctx, 'undo');
    expect(ctx.undo).toHaveBeenCalledTimes(1);
    expect(ctx.redo).not.toHaveBeenCalled();
  });

  it('redo calls redo only', () => {
    const ctx = context();
    perform(ctx, 'redo');
    expect(ctx.redo).toHaveBeenCalledTimes(1);
    expect(ctx.undo).not.toHaveBeenCalled();
  });

  it('copy-style forwards its boolean result to nothing and still calls copy', () => {
    const ctx = context();
    perform(ctx, 'copy-style');
    expect(ctx.copyElementStyle).toHaveBeenCalledTimes(1);
    expect(ctx.pasteElementStyle).not.toHaveBeenCalled();
  });

  it('paste-style calls paste and not copy', () => {
    const ctx = context();
    perform(ctx, 'paste-style');
    expect(ctx.pasteElementStyle).toHaveBeenCalledTimes(1);
    expect(ctx.copyElementStyle).not.toHaveBeenCalled();
  });
});

describe('buildCommands — theme and grid rows read their own context value', () => {
  it('toggle-theme flips light to dark', () => {
    const ctx = context({ theme: 'light' });
    perform(ctx, 'toggle-theme');
    expect(ctx.setTheme).toHaveBeenCalledTimes(1);
    expect(ctx.setTheme).toHaveBeenCalledWith('dark');
  });

  it('toggle-theme flips dark to light', () => {
    const ctx = context({ theme: 'dark' });
    perform(ctx, 'toggle-theme');
    expect(ctx.setTheme).toHaveBeenCalledWith('light');
  });

  it('toggle-grid turns a disabled grid on', () => {
    const ctx = context({ gridEnabled: false });
    perform(ctx, 'toggle-grid');
    expect(ctx.setGridEnabled).toHaveBeenCalledWith(true);
  });

  it('toggle-grid turns an enabled grid off', () => {
    const ctx = context({ gridEnabled: true });
    perform(ctx, 'toggle-grid');
    expect(ctx.setGridEnabled).toHaveBeenCalledWith(false);
  });

  it('performing a toggle twice sends the same argument, because ctx is captured', () => {
    const setTheme = vi.fn<(theme: 'light' | 'dark') => void>();
    const setGridEnabled = vi.fn<(enabled: boolean) => void>();
    const ctx = context({ theme: 'light', gridEnabled: false, setTheme, setGridEnabled });
    const table = byId(ctx);
    table.get('toggle-theme')?.perform();
    table.get('toggle-theme')?.perform();
    table.get('toggle-grid')?.perform();
    table.get('toggle-grid')?.perform();
    expect(setTheme.mock.calls).toEqual([['dark'], ['dark']]);
    expect(setGridEnabled.mock.calls).toEqual([[true], [true]]);
  });
});
