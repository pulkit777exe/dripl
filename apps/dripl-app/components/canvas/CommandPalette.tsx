'use client';

import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { Search, Layers, Square, Undo2 } from 'lucide-react';

import { useTheme } from '@/hooks/useTheme';
import { useCanvasStore } from '@/lib/store';
import { useStyleTransfer } from '@/hooks/canvas/useStyleTransfer';
import { buildCommands, filterCommands, type Command, type CommandCategory } from '@/lib/commands';
import { CanvasModal, isCanvasModalOpen } from './CanvasModal';

const categories: CommandCategory[] = ['view', 'tools', 'actions'];

export function CommandPalette() {
  const { theme, effectiveTheme, setTheme } = useTheme();

  const readOnly = useCanvasStore(state => state.readOnly);
  const zoom = useCanvasStore(state => state.zoom);
  const setZoom = useCanvasStore(state => state.setZoom);
  const undo = useCanvasStore(state => state.undo);
  const redo = useCanvasStore(state => state.redo);
  const setActiveTool = useCanvasStore(state => state.setActiveTool);
  const gridEnabled = useCanvasStore(state => state.gridEnabled);
  const setGridEnabled = useCanvasStore(state => state.setGridEnabled);
  const { copyElementStyle, pasteElementStyle } = useStyleTransfer();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const selectedItemRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setIsOpen(false);
    setQuery('');
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        if (!isOpen && isCanvasModalOpen()) return;
        event.preventDefault();
        if (isOpen) close();
        else setIsOpen(true);
      } else if (event.key === 'Escape' && isOpen) {
        close();
      }
    };

    const onOpenPalette = () => {
      if (!isCanvasModalOpen()) setIsOpen(true);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('dripl:open-command-palette', onOpenPalette);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dripl:open-command-palette', onOpenPalette);
    };
  }, [close, isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const commands = useMemo(
    () =>
      buildCommands({
        theme: effectiveTheme ?? theme ?? 'light',
        readOnly,
        setTheme,
        zoom,
        setZoom,
        undo,
        redo,
        setActiveTool,
        gridEnabled,
        setGridEnabled,
        copyElementStyle,
        pasteElementStyle,
      }),
    [
      theme,
      effectiveTheme,
      readOnly,
      setTheme,
      zoom,
      setZoom,
      undo,
      redo,
      setActiveTool,
      gridEnabled,
      setGridEnabled,
      copyElementStyle,
      pasteElementStyle,
    ]
  );

  const filteredCommands = useMemo(() => filterCommands(commands, query), [commands, query]);

  const groupedCommands = useMemo(() => {
    const groups: Record<CommandCategory, Command[]> = {
      view: [],
      tools: [],
      actions: [],
    };

    filteredCommands.forEach(cmd => {
      groups[cmd.category].push(cmd);
    });

    return groups;
  }, [filteredCommands]);

  const displayedCommands = useMemo(
    () => categories.flatMap(category => groupedCommands[category]),
    [groupedCommands]
  );

  useEffect(() => {
    setSelectedIndex(index => Math.max(0, Math.min(index, displayedCommands.length - 1)));
  }, [displayedCommands.length]);

  useEffect(() => {
    selectedItemRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIndex]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(0, Math.min(prev + 1, displayedCommands.length - 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const cmd = displayedCommands[selectedIndex];
        if (cmd) {
          cmd.perform();
          close();
        }
      }
    },
    [close, displayedCommands, selectedIndex]
  );

  const categoryLabels: Record<CommandCategory, string> = {
    view: 'View',
    tools: 'Tools',
    actions: 'Actions',
  };

  const getCategoryIcon = (category: CommandCategory) => {
    switch (category) {
      case 'view':
        return Layers;
      case 'tools':
        return Square;
      case 'actions':
        return Undo2;
    }
  };

  if (!isOpen) {
    return null;
  }

  let currentIndex = 0;

  return (
    <CanvasModal
      ariaLabel="Command palette"
      onClose={close}
      overlayClassName="items-start pt-[min(12vh,6rem)]"
      contentClassName="flex max-w-lg flex-col overflow-hidden"
    >
      <div
        className="flex items-center gap-3 px-4 py-3"
        style={{ borderBottom: '1px solid var(--color-border)' }}
      >
        <Search className="h-4 w-4 text-muted-foreground" />
        <input
          data-autofocus
          aria-label="Search commands"
          onKeyDown={handleKeyDown}
          className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground sm:text-sm"
          placeholder="Search commands..."
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <span className="text-[10px] text-muted-foreground bg-secondary px-1.5 py-0.5 rounded">
          ESC
        </span>
      </div>

      <div className="min-h-0 max-h-96 flex-1 overflow-y-auto p-1.5">
        {filteredCommands.length === 0 ? (
          <div className="px-3 py-8 text-sm text-muted-foreground text-center">
            No commands found for &apos;{query}&apos;
          </div>
        ) : (
          categories.map(category => {
            const cmds = groupedCommands[category];
            if (cmds.length === 0) return null;

            const CategoryIcon = getCategoryIcon(category);

            return (
              <div key={category}>
                <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] font-medium text-muted-foreground uppercase tracking-wider bg-background">
                  <CategoryIcon size={12} />
                  {categoryLabels[category]}
                </div>
                {cmds.map(command => {
                  const itemIndex = currentIndex++;
                  const Icon = command.icon;

                  return (
                    <button
                      key={command.id}
                      type="button"
                      ref={selectedIndex === itemIndex ? selectedItemRef : undefined}
                      aria-current={selectedIndex === itemIndex ? true : undefined}
                      className={`w-full flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                        selectedIndex === itemIndex
                          ? 'bg-accent text-tool-active-text'
                          : 'text-foreground hover:bg-accent hover:text-foreground'
                      }`}
                      onClick={() => {
                        command.perform();
                        close();
                      }}
                      onMouseEnter={() => setSelectedIndex(itemIndex)}
                    >
                      {Icon && <Icon size={16} className="text-muted-foreground" />}
                      <span className="flex-1 text-left">{command.label}</span>
                      {selectedIndex === itemIndex && (
                        <span className="text-[10px] text-muted-foreground">↵</span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      <div
        className="flex justify-between items-center px-3 py-2 text-[11px] text-muted-foreground bg-background"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <kbd className="px-1 py-0.5 bg-secondary rounded text-[10px]">↑↓</kbd> navigate
          </span>
          <span className="flex items-center gap-1">
            <kbd className="px-1 py-0.5 bg-secondary rounded text-[10px]">↵</kbd> select
          </span>
        </div>
        <span>Ctrl/Cmd + K</span>
      </div>
    </CanvasModal>
  );
}
