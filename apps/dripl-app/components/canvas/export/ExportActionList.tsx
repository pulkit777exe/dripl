'use client';

import { Clipboard, Download, Loader2, Upload } from 'lucide-react';
import type { ExportFormat } from './exportTypes';

const FORMAT_DESCRIPTIONS: Record<ExportFormat, string> = {
  png: 'Raster image',
  svg: 'Scalable vector graphics',
  json: 'Raw element data',
  dripl: 'Editable Dripl scene',
  csv: 'One row per element',
  pdf: 'Document format',
};

export interface ExportActionListProps {
  selectedFormat: ExportFormat;
  exporting: boolean;
  canImport?: boolean;
  useCustomSize: boolean;
  customWidth: string;
  customHeight: string;
  scale: number;
  onExport: (format: ExportFormat) => void;
  onCopy: () => void;
  onImport: () => void;
}

export function ExportActionList({
  selectedFormat,
  exporting,
  canImport = true,
  useCustomSize,
  customWidth,
  customHeight,
  scale,
  onExport,
  onCopy,
  onImport,
}: ExportActionListProps) {
  const subtitle =
    selectedFormat === 'png'
      ? useCustomSize
        ? `${customWidth || '?'} × ${customHeight || '?'} px`
        : `${scale}x scale`
      : FORMAT_DESCRIPTIONS[selectedFormat];

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <button
        type="button"
        onClick={() => onExport(selectedFormat)}
        disabled={exporting}
        aria-busy={exporting}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-action px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-action-hover disabled:opacity-60"
      >
        {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {exporting ? 'Exporting…' : `Export as ${selectedFormat.toUpperCase()}`}
      </button>
      <p className="text-center text-xs text-muted-foreground">{subtitle}</p>
      <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-2">
        <button
          type="button"
          onClick={onCopy}
          disabled={exporting}
          className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm font-medium hover:bg-secondary disabled:opacity-60"
        >
          <Clipboard className="size-4" aria-hidden="true" />
          Copy PNG
        </button>
        <button
          type="button"
          onClick={onImport}
          disabled={exporting || !canImport}
          className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm font-medium hover:bg-secondary disabled:opacity-60"
        >
          <Upload className="size-4" aria-hidden="true" />
          Import scene
        </button>
      </div>
    </div>
  );
}
