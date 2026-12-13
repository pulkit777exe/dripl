import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasStore } from '@/lib/store';
import { TopBar } from '@/components/canvas/TopBar';
import type { DriplElement } from '@dripl/common';


const auth = vi.hoisted(() => ({ user: null as { name?: string } | null }));
const router = vi.hoisted(() => ({ push: vi.fn() }));

const lastMenuProps = vi.hoisted(() => ({
  current: null as null | { onResetCanvas: unknown; onSaveToFile: unknown; onOpenFile: unknown },
}));

vi.mock('@/components/canvas/Menu', () => ({
  Menu: ({
    isOpen,
    activeLanguage,
    onClose,
    onResetCanvas,
    onOpenFile,
    onSaveToFile,
    onFindOnCanvas,
    onOpenHelp,
    onOpenCommandPalette,
    onLanguageChange,
    onLiveCollaboration,
  }: {
    isOpen: boolean;
    activeLanguage: string;
    onClose: () => void;
    onResetCanvas: () => void;
    onOpenFile: () => void;
    onSaveToFile: () => void;
    onExportImage: () => void;
    onFindOnCanvas: () => void;
    onOpenHelp: () => void;
    onOpenCommandPalette: () => void;
    onLanguageChange: (code: string) => void;
    onLiveCollaboration: () => void;
  }) => {
    lastMenuProps.current = { onResetCanvas, onOpenFile, onSaveToFile };
    return isOpen ? (
      <div data-testid="menu" data-active-language={activeLanguage}>
        <button onClick={onClose}>menu close</button>
        <button onClick={onFindOnCanvas}>menu find</button>
        <button onClick={onOpenHelp}>menu help</button>
        <button onClick={onOpenCommandPalette}>menu palette</button>
        <button onClick={onLiveCollaboration}>menu live</button>
        <button onClick={() => onLanguageChange('fr')}>menu language fr</button>
        <button onClick={onResetCanvas}>menu reset</button>
        <button onClick={onOpenFile}>menu open file</button>
        <button onClick={onSaveToFile}>menu save file</button>
      </div>
    ) : null;
  },
}));

vi.mock('@/components/canvas/ShareModal', () => ({
  ShareModal: ({
    isOpen,
    onClose,
    onStopCollaboration,
    feedbackMessage,
    errorMessage,
    isCollaborating,
    roomId,
    fileId,
    collaborators,
  }: {
    isOpen: boolean;
    onClose: () => void;
    fileId: string;
    onCollaborate: () => Promise<void>;
    onStopCollaboration: () => void;
    feedbackMessage: string | null;
    errorMessage: string | null;
    isCollaborating: boolean;
    roomId: string | null;
    collaborators: unknown[];
  }) =>
    isOpen ? (
      <div
        data-testid="share-modal"
        data-file-id={fileId}
        data-room-id={roomId ?? ''}
        data-collaborating={String(isCollaborating)}
        data-collaborator-count={String(collaborators.length)}
      >
        <button onClick={onClose}>modal close</button>
        <button onClick={onStopCollaboration}>modal leave</button>
        {feedbackMessage ? <p>{feedbackMessage}</p> : null}
        {errorMessage ? <p>{errorMessage}</p> : null}
      </div>
    ) : null,
}));

vi.mock('@/app/context/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const fileOps = vi.hoisted(() => ({
  handleResetCanvas: vi.fn(),
  handleSaveToFile: vi.fn(),
  handleOpenFile: vi.fn(),
  handleExportImage: vi.fn(),
  onActionDone: null as null | (() => void),
}));

vi.mock('@/hooks/useTopBarFileOps', () => ({
  useTopBarFileOps: ({ onActionDone }: { onActionDone: () => void }) => {
    fileOps.onActionDone = onActionDone;
    return {
      handleResetCanvas: fileOps.handleResetCanvas,
      handleSaveToFile: fileOps.handleSaveToFile,
      handleOpenFile: fileOps.handleOpenFile,
      handleExportImage: fileOps.handleExportImage,
    };
  },
}));

function rect(id: string): DriplElement {
  return {
    id,
    type: 'rectangle',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    strokeColor: '#000000',
    backgroundColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    version: 1,
    versionNonce: 1,
  } as DriplElement;
}

function seed(
  overrides: Partial<{
    fileId: string | null;
    roomId: string | null;
    isConnected: boolean;
    remoteUsers: Map<string, { id: string }>;
  }> = {}
) {
  useCanvasStore.setState({
    elements: [],
    elementsById: new Map(),
    selectedIds: new Set<string>(),
    fileId: overrides.fileId ?? null,
    fileName: 'untitled',
    isConnected: overrides.isConnected ?? false,
    roomId: overrides.roomId ?? null,
    remoteUsers: overrides.remoteUsers ?? new Map(),
    shouldLeaveRoom: false,
    past: [],
    future: [],
    spatialVersion: 0,
    spatialChangedIds: [],
    spatialChangedIdsVersion: 0,
  });
  useCanvasStore.getState().setElements([rect('a')], { skipHistory: true });
}

function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'Open settings and options' }));
}

function openShareModal() {
  fireEvent.click(screen.getByRole('button', { name: 'Share' }));
}

function listenFor(name: string) {
  const spy = vi.fn();
  window.addEventListener(name, spy);
  return { spy, stop: () => window.removeEventListener(name, spy) };
}

beforeEach(() => {
  auth.user = null;
  router.push.mockClear();
  vi.clearAllMocks();
  fileOps.onActionDone = null;
  lastMenuProps.current = null;
  localStorage.clear();
  document.documentElement.lang = '';
  seed();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('TopBar settings-menu toggle', () => {
  it('closes the menu when the same button is clicked again', () => {
    render(<TopBar />);

    openMenu();
    expect(screen.getByTestId('menu')).toBeInTheDocument();

    openMenu();
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();

    openMenu();
    expect(screen.getByTestId('menu')).toBeInTheDocument();
  });
});

describe('TopBar find-on-canvas', () => {
  it('dispatches the trimmed query as a window event and closes the menu', () => {
    vi.spyOn(window, 'prompt').mockReturnValue('  needle  ');
    const find = listenFor('dripl:find-on-canvas');

    render(<TopBar />);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'menu find' }));

    expect(find.spy).toHaveBeenCalledTimes(1);
    const [event] = find.spy.mock.calls[0] as [CustomEvent<{ query: string }>];
    expect(event.detail).toEqual({ query: 'needle' });
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();
    find.stop();
  });

  it('stays inert when the prompt is cancelled or blank', () => {
    const find = listenFor('dripl:find-on-canvas');
    render(<TopBar />);
    openMenu();

    vi.spyOn(window, 'prompt').mockReturnValue(null);
    fireEvent.click(screen.getByRole('button', { name: 'menu find' }));
    expect(find.spy).not.toHaveBeenCalled();

    vi.spyOn(window, 'prompt').mockReturnValue('   ');
    fireEvent.click(screen.getByRole('button', { name: 'menu find' }));
    expect(find.spy).not.toHaveBeenCalled();

    expect(screen.getByTestId('menu')).toBeInTheDocument();
    find.stop();
  });
});

describe('TopBar help and command palette from the menu', () => {
  it('dispatches open-help and open-command-palette and closes the menu', () => {
    const help = listenFor('dripl:open-help');
    const palette = listenFor('dripl:open-command-palette');

    render(<TopBar />);

    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'menu help' }));
    expect(help.spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();

    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'menu palette' }));
    expect(palette.spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();

    help.stop();
    palette.stop();
  });
});

describe('TopBar language preference', () => {
  it('persists the chosen language to state, storage and the document', () => {
    render(<TopBar />);
    openMenu();

    fireEvent.click(screen.getByRole('button', { name: 'menu language fr' }));

    expect(screen.getByTestId('menu')).toHaveAttribute('data-active-language', 'fr');
    expect(localStorage.getItem('dripl-language')).toBe('fr');
    expect(document.documentElement.lang).toBe('fr');
  });

  it('restores a stored language on mount and offers it to the menu', () => {
    localStorage.setItem('dripl-language', 'de');
    render(<TopBar />);
    openMenu();

    expect(screen.getByTestId('menu')).toHaveAttribute('data-active-language', 'de');
    expect(document.documentElement.lang).toBe('de');
  });
});

describe('TopBar onActionDone closes the menu', () => {
  it('closes the menu when a file op reports it finished', () => {
    render(<TopBar />);
    openMenu();
    expect(screen.getByTestId('menu')).toBeInTheDocument();

    expect(fileOps.onActionDone).not.toBeNull();
    act(() => fileOps.onActionDone?.());

    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();
  });

  it('forwards the four file-op callbacks to the menu unchanged', () => {
    render(<TopBar />);
    openMenu();

    expect(lastMenuProps.current).toEqual({
      onResetCanvas: fileOps.handleResetCanvas,
      onSaveToFile: fileOps.handleSaveToFile,
      onOpenFile: fileOps.handleOpenFile,
    });

    fireEvent.click(screen.getByRole('button', { name: 'menu reset' }));
    fireEvent.click(screen.getByRole('button', { name: 'menu open file' }));
    fireEvent.click(screen.getByRole('button', { name: 'menu save file' }));
    expect(fileOps.handleResetCanvas).toHaveBeenCalledTimes(1);
    expect(fileOps.handleOpenFile).toHaveBeenCalledTimes(1);
    expect(fileOps.handleSaveToFile).toHaveBeenCalledTimes(1);
  });
});

describe('TopBar leaving a collaboration session', () => {
  it('flags shouldLeaveRoom and navigates to the canvas list', () => {
    seed({ roomId: 'room-9', isConnected: true });
    render(<TopBar />);
    openShareModal();

    fireEvent.click(screen.getByRole('button', { name: 'modal leave' }));

    expect(useCanvasStore.getState().shouldLeaveRoom).toBe(true);
    expect(router.push).toHaveBeenCalledWith('/canvas');
  });

  it('leaves the flag untouched until the action is taken', () => {
    seed({ roomId: 'room-9', isConnected: true });
    render(<TopBar />);
    openShareModal();

    expect(useCanvasStore.getState().shouldLeaveRoom).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'modal close' }));
    expect(useCanvasStore.getState().shouldLeaveRoom).toBe(false);
  });
});

describe('TopBar share modal props', () => {
  it('passes the file id, room id, connection state and collaborators through', () => {
    const collaborators = new Map([
      ['u1', { id: 'u1' }],
      ['u2', { id: 'u2' }],
    ]);
    seed({ fileId: 'file-42', roomId: 'room-9', isConnected: true, remoteUsers: collaborators });

    render(<TopBar />);
    openShareModal();

    const modal = screen.getByTestId('share-modal');
    expect(modal).toHaveAttribute('data-file-id', 'file-42');
    expect(modal).toHaveAttribute('data-room-id', 'room-9');
    expect(modal).toHaveAttribute('data-collaborating', 'true');
    expect(modal).toHaveAttribute('data-collaborator-count', '2');
  });

  it('passes an empty file id when no file is open', () => {
    render(<TopBar />);
    openShareModal();

    expect(screen.getByTestId('share-modal')).toHaveAttribute('data-file-id', '');
  });

  it('opens the share modal from the menu and dismisses the menu', () => {
    render(<TopBar />);
    openMenu();

    fireEvent.click(screen.getByRole('button', { name: 'menu live' }));

    expect(screen.queryByTestId('menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('share-modal')).toBeInTheDocument();
  });

});

describe('TopBar pointer-event isolation', () => {
  it('stops mousedown from the two chrome buttons reaching an ancestor', () => {
    const onWrapperMouseDown = vi.fn();
    render(
      <div onMouseDown={onWrapperMouseDown}>
        <TopBar />
      </div>
    );

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Dripl plus' }));
    expect(onWrapperMouseDown).toHaveBeenCalledTimes(1);

    onWrapperMouseDown.mockClear();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Open settings and options' }));
    expect(onWrapperMouseDown).not.toHaveBeenCalled();

    onWrapperMouseDown.mockClear();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Share' }));
    expect(onWrapperMouseDown).not.toHaveBeenCalled();
  });

  it('still opens the menu and the modal on click', () => {
    const onWrapperMouseDown = vi.fn();
    render(
      <div onMouseDown={onWrapperMouseDown}>
        <TopBar />
      </div>
    );

    openMenu();
    expect(screen.getByTestId('menu')).toBeInTheDocument();

    openShareModal();
    expect(screen.getByTestId('share-modal')).toBeInTheDocument();
  });
});

describe('TopBar keyboard guard', () => {
  it('ignores unmodified key presses', () => {
    render(<TopBar />);

    fireEvent.keyDown(window, { key: 'o' });
    fireEvent.keyDown(window, { key: 's' });
    fireEvent.keyDown(window, { key: '/' });

    expect(fileOps.handleOpenFile).not.toHaveBeenCalled();
    expect(fileOps.handleSaveToFile).not.toHaveBeenCalled();
    const palette = listenFor('dripl:open-command-palette');
    fireEvent.keyDown(window, { key: '/' });
    expect(palette.spy).not.toHaveBeenCalled();
    palette.stop();
  });

  it('ignores shortcuts in inputs, textareas and contenteditable elements', () => {
    render(<TopBar />);

    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    Object.defineProperty(editable, 'isContentEditable', { configurable: true, value: true });
    const input = document.createElement('input');
    document.body.append(input, textarea, editable);

    fireEvent.keyDown(input, { key: 's', ctrlKey: true });
    fireEvent.keyDown(textarea, { key: 's', ctrlKey: true });
    fireEvent.keyDown(editable, { key: 's', ctrlKey: true });

    expect(fileOps.handleSaveToFile).not.toHaveBeenCalled();
    input.remove();
    textarea.remove();
    editable.remove();
  });

  it('ignores an unbound modified key', () => {
    render(<TopBar />);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'k', metaKey: true });

    expect(fileOps.handleOpenFile).not.toHaveBeenCalled();
    expect(fileOps.handleSaveToFile).not.toHaveBeenCalled();
    expect(fileOps.handleExportImage).not.toHaveBeenCalled();
  });

  it('requires shift for the export shortcut', () => {
    render(<TopBar />);

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true });
    expect(fileOps.handleExportImage).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'e', ctrlKey: true, shiftKey: true });
    expect(fileOps.handleExportImage).toHaveBeenCalledTimes(1);
  });

  it('prevents the default browser action on every bound shortcut', () => {
    render(<TopBar />);

    for (const key of ['o', 's', '/']) {
      const event = new KeyboardEvent('keydown', {
        key,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }

    const exportEvent = new KeyboardEvent('keydown', {
      key: 'E',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(exportEvent);
    expect(exportEvent.defaultPrevented).toBe(true);
  });

  it('does not double-fire a shortcut after a re-render', () => {
    const { rerender } = render(<TopBar />);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(fileOps.handleSaveToFile).toHaveBeenCalledTimes(1);

    rerender(<TopBar />);
    rerender(<TopBar />);
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });

    expect(fileOps.handleSaveToFile).toHaveBeenCalledTimes(2);
  });
});
