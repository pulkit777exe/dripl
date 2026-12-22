'use client';

import { useState, useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { useShallow } from 'zustand/shallow';
import { logError } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { resolveCanvasBackground, resolveDisplayTheme } from '@/lib/canvas/background';
import { exportCanvas, downloadBlob, importFromJson } from '@/utils/export';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import {
  buildDocumentExportOptions,
  buildRasterExportOptions,
  exportFileName,
  parseExportDimensions,
  resolveExportScope,
} from '@/lib/export-options';
import { ExportActionList } from './export/ExportActionList';
import { ExportFormatPicker } from './export/ExportFormatPicker';
import { ExportScaleOptions } from './export/ExportScaleOptions';
import { ExportStatus } from './export/ExportStatus';
import type { ExportFormat, ExportScale } from './export/exportTypes';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader, CanvasDialogDone } from './CanvasDialogChrome';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ExportModal({ isOpen, onClose }: ExportModalProps) {
  const elements = useCanvasStore(useShallow(state => state.elements));
  const editorState = useCanvasStore(
    useShallow(state => ({
      zoom: state.zoom,
      panX: state.panX,
      panY: state.panY,
      currentStrokeColor: state.currentStrokeColor,
      currentBackgroundColor: state.currentBackgroundColor,
      currentStrokeWidth: state.currentStrokeWidth,
      currentRoughness: state.currentRoughness,
      currentStrokeStyle: state.currentStrokeStyle,
      currentFillStyle: state.currentFillStyle,
      activeTool: state.activeTool,
    }))
  );
  const readOnly = useCanvasStore(state => state.readOnly);
  const selectedIds = useCanvasStore(state => state.selectedIds);
  const canvasBackground = useCanvasStore(state => state.canvasBackground);
  const theme = useCanvasStore(state => state.theme);
  const displayTheme = resolveDisplayTheme(theme);
  const exportBackground = resolveCanvasBackground(canvasBackground, displayTheme);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<ExportFormat>('png');
  const [scale, setScale] = useState<ExportScale>(2);
  const [customWidth, setCustomWidth] = useState<string>('');
  const [customHeight, setCustomHeight] = useState<string>('');
  const [useCustomSize, setUseCustomSize] = useState(false);
  const [exportSelectionOnly, setExportSelectionOnly] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    raw: string;
    name: string;
    fileId: string | null;
    roomId: string | null;
  } | null>(null);
  const importRequest = useRef(0);

  useEffect(() => {
    if (!isOpen) {
      importRequest.current++;
      setPendingImport(null);
    }
  }, [isOpen]);

  const { isVisible, modalState } = useModalAnimation(isOpen);
  const successRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportSuccess || !successRef.current) return;
    const path = successRef.current.querySelector<SVGPathElement>('svg path');
    if (path) {
      const len = Math.ceil(path.getTotalLength());
      path.style.strokeDasharray = String(len);
      path.style.strokeDashoffset = String(len);
    }
  }, [exportSuccess]);

  if (!isVisible) return null;

  const dims = parseExportDimensions(useCustomSize, customWidth, customHeight);

  const handleExport = async (format: ExportFormat) => {
    setExporting(true);
    setExportError(null);
    setExportSuccess(null);
    try {
      const exportElements = resolveExportScope(elements, selectedIds, exportSelectionOnly);

      if (exportElements.length === 0) {
        setExportError('No elements to export');
        return;
      }

      if (format === 'pdf') {
        const pngBlob = await Promise.resolve(
          exportCanvas(
            'png',
            exportElements,
            buildRasterExportOptions(dims, exportBackground, displayTheme)
          )
        );
        const url = URL.createObjectURL(pngBlob);
        const img = new window.Image();
        try {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('PDF image load timed out')), 10000);
            img.onload = () => {
              clearTimeout(timeout);
              resolve();
            };
            img.onerror = () => {
              clearTimeout(timeout);
              reject(new Error('Failed to load image for PDF'));
            };
            img.src = url;
          });

          const pdf = new jsPDF({
            orientation: img.width > img.height ? 'landscape' : 'portrait',
            unit: 'px',
            format: [img.width, img.height],
          });
          const base64 = await new Promise<string>(resolve => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.readAsDataURL(pngBlob);
          });
          pdf.addImage(base64, 'PNG', 0, 0, img.width, img.height);
          pdf.save(exportFileName('pdf'));
        } finally {
          img.onload = null;
          img.onerror = null;
          URL.revokeObjectURL(url);
        }
        setExportSuccess('PDF exported successfully');
        return;
      }

      const options = buildDocumentExportOptions(
        scale,
        dims,
        editorState,
        exportBackground,
        displayTheme
      );
      const blob = await Promise.resolve(exportCanvas(format, exportElements, options));
      downloadBlob(blob, exportFileName(format));
      setExportSuccess(`${format.toUpperCase()} exported successfully`);
    } catch (err) {
      logError('Export failed:', err);
      setExportError('Export failed. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyToClipboard = async () => {
    const exportElements = resolveExportScope(elements, selectedIds, exportSelectionOnly);

    if (exportElements.length === 0) {
      setExportError('No elements to copy');
      return;
    }

    setExporting(true);
    setExportError(null);
    try {
      const blob = await Promise.resolve(
        exportCanvas(
          'png',
          exportElements,
          buildRasterExportOptions(dims, exportBackground, displayTheme)
        )
      );
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setExportSuccess('Copied to clipboard');
    } catch (err) {
      logError('Failed to copy to clipboard:', err);
      setExportError('Failed to copy to clipboard. Try downloading instead.');
    } finally {
      setExporting(false);
    }
  };

  const handleImport = async () => {
    const { fileId, roomId } = useCanvasStore.getState();
    if (useCanvasStore.getState().readOnly) return;
    const request = ++importRequest.current;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.dripl,application/json';
    input.onchange = async event => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const raw = await file.text();
        if (request !== importRequest.current) return;
        const current = useCanvasStore.getState();
        if (current.readOnly || current.fileId !== fileId || current.roomId !== roomId) return;
        setPendingImport({ raw, name: file.name, fileId, roomId });
      } catch (err) {
        logError('Import failed:', err);
        setExportError('Failed to import canvas. Please check the file format.');
      }
    };
    input.click();
  };

  function commitImport(mode: 'merge' | 'replace') {
    const pending = pendingImport;
    setPendingImport(null);
    if (!pending) return;
    const current = useCanvasStore.getState();
    if (current.readOnly || current.fileId !== pending.fileId || current.roomId !== pending.roomId)
      return;
    try {
      const imported = importFromJson(pending.raw, current.elements, mode);
      current.setElements(imported.elements);
      setExportError(null);
      setExportSuccess(
        imported.dropped > 0
          ? `Canvas imported, but ${imported.dropped} element(s) in the file could not be read and were skipped.`
          : 'Canvas imported successfully'
      );
    } catch (error) {
      logError('Import failed:', error);
      setExportError('Failed to import canvas. Please check the file format.');
    }
  }

  return (
    <CanvasModal
      className={modalState}
      onClose={onClose}
      labelledBy="export-canvas-title"
      overlayStyle={{ backgroundColor: 'rgba(0, 0, 0, 0.3)' }}
      contentClassName="rounded-xl shadow-lg w-full max-w-lg"
      contentStyle={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
    >
      <CanvasDialogHeader
        id="export-canvas-title"
        title="Export Canvas"
        closeLabel="Close export dialog"
        onClose={onClose}
      />

      <div className="p-5 space-y-4">
        <ExportFormatPicker selectedFormat={selectedFormat} onSelect={setSelectedFormat} />

        <ExportScaleOptions
          selectedFormat={selectedFormat}
          scale={scale}
          useCustomSize={useCustomSize}
          customWidth={customWidth}
          customHeight={customHeight}
          selectedCount={selectedIds.size}
          exportSelectionOnly={exportSelectionOnly}
          onScale={setScale}
          onCustomSize={setUseCustomSize}
          onCustomWidth={setCustomWidth}
          onCustomHeight={setCustomHeight}
          onSelectionOnly={setExportSelectionOnly}
        />

        <ExportActionList
          selectedFormat={selectedFormat}
          exporting={exporting}
          canImport={!readOnly}
          useCustomSize={useCustomSize}
          customWidth={customWidth}
          customHeight={customHeight}
          scale={scale}
          onExport={handleExport}
          onCopy={handleCopyToClipboard}
          onImport={handleImport}
        />
      </div>

      <ExportStatus
        exportError={exportError}
        exportSuccess={exportSuccess}
        successRef={successRef}
        onDismissError={() => setExportError(null)}
      />
      <CanvasDialogDone onClick={onClose} />
      {pendingImport && (
        <CanvasModal
          labelledBy="canvas-import-title"
          onClose={() => setPendingImport(null)}
          contentClassName="max-w-md"
        >
          <CanvasDialogHeader
            id="canvas-import-title"
            title="Import scene"
            closeLabel="Close import confirmation"
            onClose={() => setPendingImport(null)}
          />
          <div className="space-y-3 p-5">
            <p className="break-all text-sm font-semibold">{pendingImport.name}</p>
            <p className="text-sm text-muted-foreground">
              Merge to keep the current drawing, or replace it with this file. You can undo the
              import.
            </p>
          </div>
          <footer className="canvas-dialog-footer flex-wrap">
            <button
              type="button"
              className="canvas-dialog-secondary"
              data-autofocus
              onClick={() => setPendingImport(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="canvas-dialog-secondary"
              onClick={() => commitImport('replace')}
            >
              Replace canvas
            </button>
            <button
              type="button"
              className="canvas-dialog-primary"
              onClick={() => commitImport('merge')}
            >
              Merge drawing
            </button>
          </footer>
        </CanvasModal>
      )}
    </CanvasModal>
  );
}
