'use client';

import { FileCode, FileJson, FileSpreadsheet, FileText, Image as ImageIcon } from 'lucide-react';
import type { ExportFormat } from './exportTypes';

export function ExportFormatPicker({
  selectedFormat,
  onSelect,
}: {
  selectedFormat: ExportFormat;
  onSelect: (format: ExportFormat) => void;
}) {
  return (
    <div>
      <label
        className="text-[12px] font-medium mb-2 block"
        style={{ color: 'var(--color-muted-foreground)' }}
      >
        Format
      </label>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {(['png', 'svg', 'json', 'dripl', 'csv', 'pdf'] as ExportFormat[]).map(format => (
          <button
            key={format}
            type="button"
            aria-pressed={selectedFormat === format}
            onClick={() => onSelect(format)}
            className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg border border-border px-2 py-2 text-xs font-medium transition-colors hover:bg-secondary aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:text-tool-active-text"
          >
            {getFormatIcon(format)}
            <span className="uppercase">{FORMAT_LABELS[format]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const FORMAT_LABELS: Record<ExportFormat, string> = {
  png: 'PNG',
  svg: 'SVG',
  json: 'JSON',
  dripl: 'DRIPL',
  csv: 'CSV',
  pdf: 'PDF',
};

function getFormatIcon(format: ExportFormat) {
  switch (format) {
    case 'png':
      return <ImageIcon className="w-4 h-4" />;
    case 'svg':
      return <FileCode className="w-4 h-4" />;
    case 'json':
    case 'dripl':
      return <FileJson className="w-4 h-4" />;
    case 'csv':
      return <FileSpreadsheet className="w-4 h-4" />;
    case 'pdf':
      return <FileText className="w-4 h-4" />;
  }
}
