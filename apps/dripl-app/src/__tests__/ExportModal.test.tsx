import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react';
import type { DriplElement } from '@dripl/common';

const exportCanvas = vi.fn();
const downloadBlob = vi.fn();
const importFromJson = vi.fn();

const jsPDFSave = vi.fn();
const jsPDFAddImage = vi.fn();
const jsPDFCtor = vi.fn();

vi.mock('jspdf', () => ({
  jsPDF: class {
    constructor(options: unknown) {
      jsPDFCtor(options);
    }
    addImage(...args: unknown[]) {
      jsPDFAddImage(...args);
    }
    save(name: string) {
      jsPDFSave(name);
    }
  },
}));

vi.mock('@/utils/export', () => ({
  exportCanvas: (...args: unknown[]) => exportCanvas(...args),
  downloadBlob: (...args: unknown[]) => downloadBlob(...args),
  importFromJson: (...args: unknown[]) => importFromJson(...args),
}));

vi.mock('@/hooks/useModalAnimation', () => ({
  useModalAnimation: () => ({ isVisible: mockVisible, modalState: 'is-open' }),
}));

vi.mock('@/components/canvas/export/ExportFormatPicker', () => ({
  ExportFormatPicker: (props: { onSelect: (f: 'png' | 'svg' | 'pdf' | 'json') => void }) => (
    <div data-testid="format-picker">
      <button onClick={() => props.onSelect('svg')}>pick-svg</button>
    </div>
  ),
}));

vi.mock('@/components/canvas/export/ExportScaleOptions', () => ({
  ExportScaleOptions: () => <div data-testid="scale-options" />,
}));

vi.mock('@/components/canvas/export/ExportActionList', () => ({
  ExportActionList: (props: {
    exporting: boolean;
    onExport: (f: 'png' | 'svg' | 'pdf' | 'json') => void;
    onCopy: () => void;
    onImport: () => void;
  }) => (
    <div data-testid="action-list" data-exporting={String(props.exporting)}>
      <button onClick={() => props.onExport('png')}>do-export-png</button>
      <button onClick={() => props.onExport('pdf')}>do-export-pdf</button>
      <button onClick={() => props.onExport('json')}>do-export-json</button>
      <button onClick={props.onCopy}>do-copy</button>
      <button onClick={props.onImport}>do-import</button>
    </div>
  ),
}));

vi.mock('@/components/canvas/export/ExportStatus', () => ({
  ExportStatus: (props: {
    exportError: string | null;
    exportSuccess: string | null;
    onDismissError: () => void;
    successRef: React.RefObject<HTMLDivElement | null>;
  }) => (
    <div data-testid="status" ref={props.successRef}>
      {props.exportError && (
        <div>
          <span>{props.exportError}</span>
          <button onClick={props.onDismissError}>dismiss</button>
        </div>
      )}
      {props.exportSuccess && (
        <div>
          <span>{props.exportSuccess}</span>

          <svg>
            <path data-testid="tick" d="M0 0 L10 10" />
          </svg>
        </div>
      )}
    </div>
  ),
}));

import { useCanvasStore } from '@/lib/store';
import { resolveExportScope } from '@/lib/export-options';
import { ExportModal } from '@/components/canvas/ExportModal';

let mockVisible = true;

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

function seedStore(opts: { elements?: DriplElement[]; selected?: string[] } = {}) {
  useCanvasStore.setState({
    elements: opts.elements ?? [element('a'), element('b')],
    selectedIds: new Set(opts.selected ?? []),
    canvasBackground: null,
    theme: 'light',
  } as never);
}

async function clickAndSettle(label: string) {
  await act(async () => {
    fireEvent.click(screen.getByText(label));
  });
  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

function stubImage(width: number, height: number, mode: 'load' | 'error' = 'load') {
  class StubImage {
    width = width;
    height = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      setTimeout(() => {
        if (mode === 'load') this.onload?.();
        else this.onerror?.();
      }, 0);
    }
  }
  vi.stubGlobal('Image', StubImage);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function patchPathLength(length: number) {
  const proto = Object.getPrototypeOf(document.createElementNS(SVG_NS, 'path'));
  Object.defineProperty(proto, 'getTotalLength', {
    configurable: true,
    value: () => length,
  });
}

patchPathLength(42.4);

beforeEach(() => {
  mockVisible = true;
  patchPathLength(42.4);
  vi.clearAllMocks();
  vi.useRealTimers();
  exportCanvas.mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
  importFromJson.mockReturnValue({ elements: [element('imported')], dropped: 0 });
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true)
  );
  seedStore();
  document.body.innerHTML = '';
});

describe('ExportModal download', () => {
  it('exports the whole scene and reports success', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    expect(exportCanvas).toHaveBeenCalledTimes(1);
    expect(exportCanvas.mock.calls[0]![1]).toHaveLength(2);
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(screen.getByText('PNG exported successfully')).toBeInTheDocument();
  });

  it('names the success message after the format', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-json');

    expect(screen.getByText('JSON exported successfully')).toBeInTheDocument();
  });

  it('refuses to export an empty canvas and calls nothing', async () => {
    seedStore({ elements: [] });
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    expect(exportCanvas).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(screen.getByText('No elements to export')).toBeInTheDocument();
  });

  it('surfaces an export failure and releases the busy flag', async () => {
    exportCanvas.mockRejectedValue(new Error('canvas is tainted'));
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    expect(screen.getByText('Export failed. Please try again.')).toBeInTheDocument();
    expect(screen.getByTestId('action-list').dataset.exporting).toBe('false');
  });

  it('clears a previous error when a later export succeeds', async () => {
    exportCanvas.mockRejectedValueOnce(new Error('boom'));
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');
    expect(screen.getByText('Export failed. Please try again.')).toBeInTheDocument();

    await clickAndSettle('do-export-png');

    expect(screen.queryByText('Export failed. Please try again.')).toBeNull();
    expect(screen.getByText('PNG exported successfully')).toBeInTheDocument();
  });

  it('dismisses an error on request', async () => {
    exportCanvas.mockRejectedValue(new Error('boom'));
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    await act(async () => {
      fireEvent.click(screen.getByText('dismiss'));
    });

    expect(screen.queryByText('Export failed. Please try again.')).toBeNull();
  });
});

describe('ExportModal scope', () => {
  it('exports only the selection when asked and something is selected', async () => {
    seedStore({ elements: [element('a'), element('b'), element('c')], selected: ['a'] });
    render(<ExportModal isOpen onClose={vi.fn()} />);

    const scope = resolveScopeBySelectionOnly(true);
    expect(scope.map(e => e.id)).toEqual(['a']);
  });

  it('falls back to the whole scene when selection-only is on with nothing selected', async () => {
    seedStore({ elements: [element('a')], selected: [] });
    expect(resolveScopeBySelectionOnly(true).map(e => e.id)).toEqual(['a']);
    expect(resolveScopeBySelectionOnly(false).map(e => e.id)).toEqual(['a']);
  });
});

function resolveScopeBySelectionOnly(selectionOnly: boolean): DriplElement[] {
  const { elements, selectedIds } = useCanvasStore.getState();
  return resolveExportScope(elements, selectedIds, selectionOnly);
}

describe('ExportModal PDF branch', () => {
  it('renders a PNG, wraps it in a landscape PDF, and revokes the object URL', async () => {
    stubImage(800, 400);
    render(<ExportModal isOpen onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByText('do-export-pdf'));
    });
    await waitFor(() => screen.getByText('PDF exported successfully'));

    expect(exportCanvas.mock.calls[0]![0]).toBe('png');
    expect(jsPDFCtor).toHaveBeenCalledWith(
      expect.objectContaining({ orientation: 'landscape', unit: 'px', format: [800, 400] })
    );
    expect(jsPDFAddImage).toHaveBeenCalled();
    expect(jsPDFSave).toHaveBeenCalledWith(expect.stringMatching(/\.pdf$/));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
    expect(screen.getByText('PDF exported successfully')).toBeInTheDocument();
  });

  it('chooses portrait for a tall image', async () => {
    stubImage(400, 800);
    render(<ExportModal isOpen onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByText('do-export-pdf'));
    });
    await screen.findByText('PDF exported successfully');

    expect(jsPDFCtor).toHaveBeenCalledWith(
      expect.objectContaining({ orientation: 'portrait', format: [400, 800] })
    );
  });

  it('reports a PDF whose image never loads, and saves nothing', async () => {
    stubImage(0, 0, 'error');
    render(<ExportModal isOpen onClose={vi.fn()} />);

    await act(async () => {
      fireEvent.click(screen.getByText('do-export-pdf'));
    });
    await screen.findByText('Export failed. Please try again.');
    await waitFor(() => expect(screen.getByTestId('action-list').dataset.exporting).toBe('false'));

    expect(jsPDFSave).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });
});

describe('ExportModal clipboard', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public items: Record<string, Blob>) {}
      }
    );
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { write: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it('copies a PNG and confirms', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-copy');

    expect(navigator.clipboard.write).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Copied to clipboard')).toBeInTheDocument();
  });

  it('always copies a PNG regardless of the chosen format', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByText('pick-svg'));
    });
    await clickAndSettle('do-copy');

    expect(exportCanvas.mock.calls[0]![0]).toBe('png');
  });

  it('refuses to copy an empty canvas and writes nothing', async () => {
    seedStore({ elements: [] });
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-copy');

    expect(navigator.clipboard.write).not.toHaveBeenCalled();
    expect(screen.getByText('No elements to copy')).toBeInTheDocument();
  });

  it('points at downloading when the clipboard write fails', async () => {
    vi.mocked(navigator.clipboard.write).mockRejectedValue(new Error('denied'));
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-copy');

    expect(
      screen.getByText('Failed to copy to clipboard. Try downloading instead.')
    ).toBeInTheDocument();
  });
});

describe('ExportModal import', () => {
  let createdInputs: HTMLInputElement[] = [];
  let clickSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    createdInputs = [];
    clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
      this: HTMLInputElement
    ) {
      createdInputs.push(this);
    });
  });

  afterEach(() => {
    clickSpy.mockRestore();
  });

  async function runImport(file: File | null) {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-import');

    const input = createdInputs[0]!;
    expect(input.accept).toBe('.dripl,application/json');

    if (file === null) {
      await act(async () => {
        input.onchange?.({ target: { files: [] } } as unknown as Event);
      });
      return;
    }

    await act(async () => {
      input.onchange?.({ target: { files: [file] } } as unknown as Event);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  function jsonFile(body: string) {
    const file = new File([body], 'canvas.dripl', { type: 'application/json' });
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: async () => body,
    });
    return file;
  }

  it('replaces the canvas when the user confirms', async () => {
    await runImport(jsonFile('{"elements":[]}'));
    fireEvent.click(screen.getByRole('button', { name: 'Replace canvas' }));
    expect(importFromJson.mock.calls[0]![2]).toBe('replace');
    expect(screen.getByText('Canvas imported successfully')).toBeInTheDocument();
  });

  it('merges only when the user chooses Merge drawing', async () => {
    await runImport(jsonFile('{"elements":[]}'));
    fireEvent.click(screen.getByRole('button', { name: 'Merge drawing' }));

    expect(importFromJson.mock.calls[0]![2]).toBe('merge');
  });

  it('merges against the latest canvas after the file picker has opened', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-import');
    act(() => {
      useCanvasStore.getState().addElement(element('peer-addition'));
    });
    const input = createdInputs[0]!;
    await act(async () => {
      input.onchange?.({ target: { files: [jsonFile('{"elements":[]}')] } } as unknown as Event);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Merge drawing' }));
    expect(importFromJson.mock.calls[0]![1]).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'peer-addition' })])
    );
  });

  it('says how many elements were skipped rather than claiming a clean import', async () => {
    importFromJson.mockReturnValue({ elements: [element('a')], dropped: 3 });
    await runImport(jsonFile('{"elements":[]}'));
    fireEvent.click(screen.getByRole('button', { name: 'Merge drawing' }));

    expect(screen.getByText(/3 element\(s\) in the file could not be read/)).toBeInTheDocument();
  });

  it('cancels a selected scene without importing it', async () => {
    await runImport(jsonFile('{"elements":[]}'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(importFromJson).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Import scene' })).not.toBeInTheDocument();
  });

  it('does nothing when the file dialog is dismissed', async () => {
    await runImport(null);

    expect(importFromJson).not.toHaveBeenCalled();
    expect(screen.queryByText(/Failed to import/)).toBeNull();
    expect(screen.queryByText(/Canvas imported/)).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });

  it('reports a file it cannot parse instead of throwing', async () => {
    importFromJson.mockImplementation(() => {
      throw new Error('Unexpected token');
    });
    await runImport(jsonFile('not json at all'));
    fireEvent.click(screen.getByRole('button', { name: 'Merge drawing' }));

    expect(
      screen.getByText('Failed to import canvas. Please check the file format.')
    ).toBeInTheDocument();
  });
});

describe('ExportModal success animation', () => {
  it('prepares the tick for its draw-in by setting dasharray from the path length', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    const tick = screen.getByTestId('tick');
    expect(tick.style.strokeDasharray).toBe('43');
    expect(tick.style.strokeDashoffset).toBe('43');
  });

  it('leaves the tick untouched until an export has actually succeeded', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);

    expect(screen.queryByTestId('tick')).toBeNull();
  });
});

describe('ExportModal chrome', () => {
  it('renders nothing while the exit animation has not started', async () => {
    mockVisible = false;
    const { container } = render(<ExportModal isOpen onClose={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
    expect(document.body.textContent).toBe('');
  });

  it('closes on a backdrop click', async () => {
    const onClose = vi.fn();
    render(<ExportModal isOpen onClose={onClose} />);

    const backdrop = document.querySelector('.t-modal')!;
    fireEvent.click(backdrop);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when the panel itself is clicked', async () => {
    const onClose = vi.fn();
    render(<ExportModal isOpen onClose={onClose} />);

    const panel = document.querySelector('.t-modal > div')!;
    fireEvent.click(panel);

    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes from the title-bar button', async () => {
    const onClose = vi.fn();
    render(<ExportModal isOpen onClose={onClose} />);

    const closeButton = screen.getByText('Export Canvas').parentElement!.querySelector('button')!;
    expect(closeButton).toHaveClass('canvas-dialog-close');

    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uses the light theme-default canvas when no background is stored', async () => {
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    const options = exportCanvas.mock.calls[0]![2] as { background: string; theme: string };
    expect(options.background).toBe('#F0EDE6');
    expect(options.theme).toBe('light');
  });

  it('uses the dark theme-default canvas and forwards the dark theme', async () => {
    useCanvasStore.setState({ theme: 'dark' } as never);
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    const options = exportCanvas.mock.calls[0]![2] as { background: string; theme: string };
    expect(options.background).toBe('#1C1A17');
    expect(options.theme).toBe('dark');
  });

  it('uses the canvas background when one is set', async () => {
    useCanvasStore.setState({ canvasBackground: '#ff00ff' } as never);
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    const options = exportCanvas.mock.calls[0]![2] as { background: string; theme: string };
    expect(options.background).toBe('#ff00ff');
    expect(options.theme).toBe('light');
    await waitFor(() => expect(exportCanvas).toHaveBeenCalled());
  });

  it('filters a stored background in the dark theme, exactly like the canvas', async () => {
    useCanvasStore.setState({ canvasBackground: '#ffffff', theme: 'dark' } as never);
    render(<ExportModal isOpen onClose={vi.fn()} />);
    await clickAndSettle('do-export-png');

    const options = exportCanvas.mock.calls[0]![2] as { background: string; theme: string };
    expect(options.background).toBe('#121212');
    expect(options.theme).toBe('dark');
  });
});
