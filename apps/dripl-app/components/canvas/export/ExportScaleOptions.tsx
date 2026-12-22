'use client';

import { Square } from 'lucide-react';
import type { ExportFormat, ExportScale } from './exportTypes';

export function ExportScaleOptions({
  selectedFormat,
  scale,
  useCustomSize,
  customWidth,
  customHeight,
  selectedCount,
  exportSelectionOnly,
  onScale,
  onCustomSize,
  onCustomWidth,
  onCustomHeight,
  onSelectionOnly,
}: {
  selectedFormat: ExportFormat;
  scale: ExportScale;
  useCustomSize: boolean;
  customWidth: string;
  customHeight: string;
  selectedCount: number;
  exportSelectionOnly: boolean;
  onScale: (scale: ExportScale) => void;
  onCustomSize: (enabled: boolean) => void;
  onCustomWidth: (width: string) => void;
  onCustomHeight: (height: string) => void;
  onSelectionOnly: (enabled: boolean) => void;
}) {
  const supportsDimensions = ['png', 'svg', 'pdf'].includes(selectedFormat);
  if (!supportsDimensions && selectedCount === 0) return null;

  const inputClass =
    'min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-base sm:text-sm';

  return (
    <div>
      <div className="space-y-3">
        {supportsDimensions && (
          <div className="space-y-3">
            {selectedFormat === 'png' && (
              <div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">Scale</p>
                <div className="flex gap-1.5">
                  {([1, 2, 3, 4] as ExportScale[]).map(s => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={scale === s && !useCustomSize}
                      onClick={() => {
                        onScale(s);
                        onCustomSize(false);
                      }}
                      className="min-h-10 flex-1 rounded-lg border border-border text-xs font-medium transition-colors hover:bg-secondary aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:text-tool-active-text"
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label
              className="flex items-center gap-2 text-[12px] cursor-pointer"
              style={{ color: 'var(--color-muted-foreground)' }}
            >
              <input
                type="checkbox"
                checked={useCustomSize}
                onChange={e => onCustomSize(e.target.checked)}
                className="rounded w-3.5 h-3.5"
                style={{ accentColor: 'var(--color-action)' }}
              />
              Custom dimensions
            </label>
            {useCustomSize && (
              <div className="flex gap-2 items-center">
                <input
                  type="number"
                  aria-label="Width in pixels"
                  placeholder="Width"
                  value={customWidth}
                  onChange={e => onCustomWidth(e.target.value)}
                  className={inputClass}
                  min={100}
                  max={8192}
                />
                <span style={{ color: 'var(--color-muted-foreground)' }}>×</span>
                <input
                  type="number"
                  aria-label="Height in pixels"
                  placeholder="Height"
                  value={customHeight}
                  onChange={e => onCustomHeight(e.target.value)}
                  className={inputClass}
                  min={100}
                  max={8192}
                />
                <span className="text-[11px]" style={{ color: 'var(--color-muted-foreground)' }}>
                  px
                </span>
              </div>
            )}
          </div>
        )}
        {selectedCount > 0 && (
          <label
            className="flex items-center gap-2 text-[12px] cursor-pointer"
            style={{ color: 'var(--color-muted-foreground)' }}
          >
            <input
              type="checkbox"
              checked={exportSelectionOnly}
              onChange={e => onSelectionOnly(e.target.checked)}
              className="rounded w-3.5 h-3.5"
              style={{ accentColor: 'var(--color-action)' }}
            />
            <Square size={12} />
            Export selected only ({selectedCount})
          </label>
        )}
      </div>
    </div>
  );
}
