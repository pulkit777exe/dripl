'use client';

import { useMemo, useState } from 'react';
import { BarChart3, LineChart, Radar } from 'lucide-react';
import {
  chartElements,
  parseChartData,
  supportsRadar,
  type ChartData,
  type ChartKind,
  type ChartOptions,
} from '@/lib/canvas/chart-data';
import { ScenePreview } from '@/components/catalogue/ScenePreview';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader } from './CanvasDialogChrome';

export function PasteChartModal({
  data,
  onClose,
  onInsert,
  initialKind = 'bar',
  initialOptions = {},
  editing = false,
  error,
}: {
  data: ChartData;
  onClose: () => void;
  onInsert: (kind: ChartKind | 'text', data?: ChartData, options?: ChartOptions) => void;
  initialKind?: ChartKind;
  initialOptions?: ChartOptions;
  editing?: boolean;
  error?: string | null;
}) {
  const [kind, setKind] = useState<ChartKind>(initialKind);
  const [table, setTable] = useState(() =>
    [
      ['', ...data.series.map(series => series.name)],
      ...data.labels.map((label, index) => [
        label,
        ...data.series.map(series => String(series.values[index])),
      ]),
    ]
      .map(row => row.map(cell => '"' + cell.replaceAll('"', '""') + '"').join('\t'))
      .join('\n')
  );
  const [title, setTitle] = useState(initialOptions.title ?? '');
  const [showValues, setShowValues] = useState(initialOptions.showValues ?? true);
  const [palette, setPalette] = useState(initialOptions.palette ?? 0);
  const edited = useMemo(() => parseChartData(table), [table]);
  const radarValid = edited !== null && supportsRadar(edited);
  const canInsert = edited !== null && (kind !== 'radar' || radarValid);
  const preview = useMemo(
    () => (edited ? chartElements(edited, kind, { title, showValues, palette }) : []),
    [edited, kind, title, showValues, palette]
  );
  return (
    <CanvasModal labelledBy="paste-chart-title" onClose={onClose} contentClassName="max-w-xl">
      <CanvasDialogHeader
        id="paste-chart-title"
        title={editing ? 'Edit chart' : 'Paste chart'}
        closeLabel="Close chart import"
        onClose={onClose}
      />
      <div className="space-y-4 p-5">
        <p className="text-sm text-muted-foreground">
          {edited
            ? `${edited.labels.length} categories · ${edited.series.length} series`
            : 'Check the table values'}
        </p>
        <div
          role="group"
          aria-label="Chart type"
          className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-3"
        >
          <button
            type="button"
            aria-pressed={kind === 'bar'}
            className={`canvas-dialog-secondary ${kind === 'bar' ? 'bg-secondary ring-1 ring-action' : ''}`}
            onClick={() => setKind('bar')}
          >
            <BarChart3 size={18} /> Bar chart
          </button>
          <button
            type="button"
            aria-pressed={kind === 'line'}
            className={`canvas-dialog-secondary ${kind === 'line' ? 'bg-secondary ring-1 ring-action' : ''}`}
            onClick={() => setKind('line')}
          >
            <LineChart size={18} /> Line chart
          </button>
          <button
            type="button"
            aria-pressed={kind === 'radar'}
            disabled={!radarValid}
            title={!radarValid ? 'Radar charts require 3–12 categories' : undefined}
            className={`canvas-dialog-secondary ${kind === 'radar' ? 'bg-secondary ring-1 ring-action' : ''}`}
            onClick={() => setKind('radar')}
          >
            <Radar size={18} /> Radar
          </button>
        </div>
        {kind === 'radar' && !radarValid && (
          <p role="alert" className="text-sm text-error">
            Radar charts require 3–12 categories.
          </p>
        )}
        {editing && (
          <p className="text-xs text-muted-foreground">
            Applying changes regenerates the chart layout and individual shape styles at its current
            location.
          </p>
        )}
        <label className="block text-sm font-medium">
          Chart title
          <input
            value={title}
            onChange={event => setTitle(event.target.value)}
            maxLength={80}
            placeholder="Optional title"
            className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm"
          />
        </label>
        <details open={editing || undefined}>
          <summary className="cursor-pointer text-sm font-medium">Edit chart data</summary>
          <textarea
            aria-label="Chart data"
            value={table}
            onChange={event => setTable(event.target.value)}
            maxLength={10000}
            rows={4}
            spellCheck={false}
            className="mt-2 w-full rounded-lg border border-border bg-card p-2 font-mono text-xs"
          />
          {!edited && (
            <p role="alert" className="text-sm text-error">
              Enter a rectangular numeric table with category labels.
            </p>
          )}
        </details>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showValues}
              onChange={event => setShowValues(event.target.checked)}
            />{' '}
            Show values
          </label>
          <button
            type="button"
            className="canvas-dialog-secondary"
            onClick={() => setPalette(value => (value + 1) % 4)}
          >
            Change colors
          </button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <div className="overflow-hidden rounded-xl border border-border">
          <ScenePreview elements={preview} />
        </div>
      </div>
      <footer className="canvas-dialog-footer flex-wrap">
        <button type="button" className="canvas-dialog-secondary" onClick={onClose}>
          Cancel
        </button>
        {!editing && (
          <button
            type="button"
            className="canvas-dialog-secondary"
            onClick={() => onInsert('text')}
          >
            Paste as text
          </button>
        )}
        <button
          type="button"
          className="canvas-dialog-primary"
          disabled={!canInsert}
          onClick={() => edited && onInsert(kind, edited, { title, showValues, palette })}
        >
          {editing ? 'Apply changes' : 'Insert chart'}
        </button>
      </footer>
    </CanvasModal>
  );
}
