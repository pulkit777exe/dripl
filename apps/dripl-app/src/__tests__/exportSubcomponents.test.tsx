import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ExportFormatPicker } from '@/components/canvas/export/ExportFormatPicker';
import { ExportScaleOptions } from '@/components/canvas/export/ExportScaleOptions';
import { ExportActionList } from '@/components/canvas/export/ExportActionList';
import { ExportStatus } from '@/components/canvas/export/ExportStatus';
import type { ExportFormat, ExportScale } from '@/components/canvas/export/exportTypes';

describe('ExportFormatPicker', () => {
  it('offers every format with a label matching its extension', () => {
    render(<ExportFormatPicker selectedFormat="png" onSelect={vi.fn()} />);
    for (const label of ['PNG', 'SVG', 'JSON', 'DRIPL', 'CSV', 'PDF']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });

  it('highlights only the selected format', () => {
    render(<ExportFormatPicker selectedFormat="svg" onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'SVG' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'PNG' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('reports the chosen format', () => {
    const onSelect = vi.fn();
    render(<ExportFormatPicker selectedFormat="png" onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: 'PDF' }));
    expect(onSelect).toHaveBeenCalledWith('pdf');

    fireEvent.click(screen.getByRole('button', { name: 'DRIPL' }));
    expect(onSelect).toHaveBeenCalledWith('dripl');
  });
});

describe('ExportScaleOptions', () => {
  function setup(overrides: Partial<React.ComponentProps<typeof ExportScaleOptions>> = {}) {
    const handlers = {
      onScale: vi.fn(),
      onCustomSize: vi.fn(),
      onCustomWidth: vi.fn(),
      onCustomHeight: vi.fn(),
      onSelectionOnly: vi.fn(),
    };
    const utils = render(
      <ExportScaleOptions
        selectedFormat="png"
        scale={2}
        useCustomSize={false}
        customWidth=""
        customHeight=""
        selectedCount={0}
        exportSelectionOnly={false}
        {...handlers}
        {...overrides}
      />
    );
    return { ...utils, ...handlers };
  }

  it('hides itself for formats that ignore raster scale', () => {
    for (const format of ['json', 'dripl', 'csv'] as ExportFormat[]) {
      const { container, unmount } = setup({ selectedFormat: format });
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('offers selection-only export for document formats', () => {
    setup({ selectedFormat: 'dripl', selectedCount: 2 });
    expect(screen.getByLabelText('Export selected only (2)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '2x' })).not.toBeInTheDocument();
  });

  it('shows the scale buttons for raster formats', () => {
    setup();
    for (const s of [1, 2, 3, 4]) {
      expect(screen.getByRole('button', { name: `${s}x` })).toBeInTheDocument();
    }
  });

  it('picks a scale and leaves custom dimensions', () => {
    const { onScale, onCustomSize } = setup({ useCustomSize: true });

    fireEvent.click(screen.getByRole('button', { name: '4x' }));

    expect(onScale).toHaveBeenCalledWith(4);
    expect(onCustomSize).toHaveBeenCalledWith(false);
  });

  it('marks the active scale only while custom size is off', () => {
    const { rerender } = setup({ scale: 3 });
    expect(screen.getByRole('button', { name: '3x' })).toHaveAttribute('aria-pressed', 'true');

    rerender(
      <ExportScaleOptions
        selectedFormat="png"
        scale={3}
        useCustomSize
        customWidth=""
        customHeight=""
        selectedCount={0}
        exportSelectionOnly={false}
        onScale={vi.fn()}
        onCustomSize={vi.fn()}
        onCustomWidth={vi.fn()}
        onCustomHeight={vi.fn()}
        onSelectionOnly={vi.fn()}
      />
    );
    expect(screen.getByRole('button', { name: '3x' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('reveals the dimension inputs only in custom mode', () => {
    const { rerender } = setup();
    expect(screen.queryByPlaceholderText('Width')).not.toBeInTheDocument();

    rerender(
      <ExportScaleOptions
        selectedFormat="png"
        scale={2}
        useCustomSize
        customWidth="1200"
        customHeight="800"
        selectedCount={0}
        exportSelectionOnly={false}
        onScale={vi.fn()}
        onCustomSize={vi.fn()}
        onCustomWidth={vi.fn()}
        onCustomHeight={vi.fn()}
        onSelectionOnly={vi.fn()}
      />
    );

    expect(screen.getByPlaceholderText('Width')).toHaveValue(1200);
    expect(screen.getByPlaceholderText('Height')).toHaveValue(800);
  });

  it('toggles custom dimensions and reports the dimensions as strings', () => {
    const { onCustomSize, onCustomWidth, onCustomHeight, rerender } = setup();

    fireEvent.click(screen.getByLabelText('Custom dimensions'));
    expect(onCustomSize).toHaveBeenCalledWith(true);

    rerender(
      <ExportScaleOptions
        selectedFormat="png"
        scale={2}
        useCustomSize
        customWidth=""
        customHeight=""
        selectedCount={0}
        exportSelectionOnly={false}
        onScale={vi.fn()}
        onCustomSize={onCustomSize}
        onCustomWidth={onCustomWidth}
        onCustomHeight={onCustomHeight}
        onSelectionOnly={vi.fn()}
      />
    );
    fireEvent.change(screen.getByPlaceholderText('Width'), { target: { value: '640' } });
    fireEvent.change(screen.getByPlaceholderText('Height'), { target: { value: '480' } });

    expect(onCustomWidth).toHaveBeenCalledWith('640');
    expect(onCustomHeight).toHaveBeenCalledWith('480');
  });

  it('offers the selection-only toggle only when something is selected', () => {
    const { rerender } = setup({ selectedCount: 0 });
    expect(screen.queryByLabelText(/Export selected only/)).not.toBeInTheDocument();

    rerender(
      <ExportScaleOptions
        selectedFormat="png"
        scale={2}
        useCustomSize={false}
        customWidth=""
        customHeight=""
        selectedCount={3}
        exportSelectionOnly={false}
        onScale={vi.fn()}
        onCustomSize={vi.fn()}
        onCustomWidth={vi.fn()}
        onCustomHeight={vi.fn()}
        onSelectionOnly={vi.fn()}
      />
    );
    expect(screen.getByLabelText('Export selected only (3)')).toBeInTheDocument();
  });

  it('reflects the selection-only state', () => {
    const { rerender } = setup({ selectedCount: 2, exportSelectionOnly: true });
    expect(screen.getByLabelText('Export selected only (2)')).toBeChecked();

    rerender(
      <ExportScaleOptions
        selectedFormat="png"
        scale={2}
        useCustomSize={false}
        customWidth=""
        customHeight=""
        selectedCount={2}
        exportSelectionOnly={false}
        onScale={vi.fn()}
        onCustomSize={vi.fn()}
        onCustomWidth={vi.fn()}
        onCustomHeight={vi.fn()}
        onSelectionOnly={vi.fn()}
      />
    );
    expect(screen.getByLabelText('Export selected only (2)')).not.toBeChecked();
  });
});

describe('ExportActionList', () => {
  function setup(overrides: Partial<React.ComponentProps<typeof ExportActionList>> = {}) {
    const handlers = { onExport: vi.fn(), onCopy: vi.fn(), onImport: vi.fn() };
    const utils = render(
      <ExportActionList
        selectedFormat="png"
        exporting={false}
        useCustomSize={false}
        customWidth=""
        customHeight=""
        scale={2}
        {...handlers}
        {...overrides}
      />
    );
    return { ...utils, ...handlers };
  }

  it.each(['png', 'svg', 'json', 'dripl', 'csv', 'pdf'] as ExportFormat[])(
    'exports the selected %s format',
    selectedFormat => {
      const { onExport } = setup({ selectedFormat });
      fireEvent.click(
        screen.getByRole('button', { name: `Export as ${selectedFormat.toUpperCase()}` })
      );
      expect(onExport).toHaveBeenCalledExactlyOnceWith(selectedFormat);
    }
  );

  it('shows the active export settings in the PNG subtitle', () => {
    const { rerender } = setup({ scale: 3 });
    expect(screen.getByText('3x scale')).toBeInTheDocument();

    rerender(
      <ExportActionList
        selectedFormat="png"
        exporting={false}
        useCustomSize
        customWidth="1200"
        customHeight="800"
        scale={2}
        onExport={vi.fn()}
        onCopy={vi.fn()}
        onImport={vi.fn()}
      />
    );
    expect(screen.getByText('1200 × 800 px')).toBeInTheDocument();
  });

  it('shows a placeholder for an unfinished custom size', () => {
    setup({ useCustomSize: true, customWidth: '1200', customHeight: '' });
    expect(screen.getByText('1200 × ? px')).toBeInTheDocument();
  });

  it('prevents overlapping exports, copies, and imports while busy', () => {
    setup({ exporting: true });
    expect(screen.getByRole('button', { name: 'Exporting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy PNG' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import scene' })).toBeDisabled();
  });

  it('wires copy and import', () => {
    const { onCopy, onImport } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Copy PNG/ }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Import scene/ }));
    expect(onImport).toHaveBeenCalledTimes(1);
  });
});

describe('ExportStatus', () => {
  it('renders nothing when there is no status to report', () => {
    const { container } = render(
      <ExportStatus
        exportError={null}
        exportSuccess={null}
        successRef={createRef<HTMLDivElement>()}
        onDismissError={vi.fn()}
      />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows an error with a dismiss action', () => {
    const onDismissError = vi.fn();
    render(
      <ExportStatus
        exportError="Export failed. Please try again."
        exportSuccess={null}
        successRef={createRef<HTMLDivElement>()}
        onDismissError={onDismissError}
      />
    );

    expect(screen.getByText('Export failed. Please try again.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it('shows a success message with the animated check anchor', () => {
    const successRef = createRef<HTMLDivElement>();
    const { container } = render(
      <ExportStatus
        exportError={null}
        exportSuccess="PNG exported successfully"
        successRef={successRef}
        onDismissError={vi.fn()}
      />
    );

    expect(screen.getByText('PNG exported successfully')).toBeInTheDocument();
    expect(successRef.current).toBe(container.querySelector('.t-success-check'));
  });

  it('shows both when an error follows an earlier success', () => {
    render(
      <ExportStatus
        exportError="Failed to copy to clipboard."
        exportSuccess="PNG exported successfully"
        successRef={createRef<HTMLDivElement>()}
        onDismissError={vi.fn()}
      />
    );
    expect(screen.getByText('Failed to copy to clipboard.')).toBeInTheDocument();
    expect(screen.getByText('PNG exported successfully')).toBeInTheDocument();
  });
});

describe('ExportScale type surface', () => {
  it('accepts only the documented scales', () => {
    const scales: ExportScale[] = [1, 2, 3, 4];
    expect(scales).toHaveLength(4);
  });
});
