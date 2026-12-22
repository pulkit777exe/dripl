'use client';

import dynamic from 'next/dynamic';
import { useCanvasStore } from '@/lib/store';
import { useMemo, useState } from 'react';
import type { DriplElement } from '@dripl/common';
import { ImageCropModal } from './ImageCropModal';
import { SelectionUtilities } from './properties/SelectionUtilities';
import { FrameSection } from './properties/FrameSection';
import { ElementNavigationSection } from './properties/ElementNavigationSection';
import { PasteChartModal } from './PasteChartModal';
import { findEditableChart, replaceChart, type EditableChart } from '@/lib/canvas/edit-chart';
import { ArrangeSection } from './properties/ArrangeSection';
import { BackgroundSection, StrokeSection } from './properties/ColorSections';
import { FontFamilySection, FontSizeSection } from './properties/TypographySection';
import {
  EdgesSection,
  SloppinessSection,
  StrokeStyleSection,
  StrokeWidthSection,
} from './properties/StrokeSections';
import { ArrowTypeSection, ArrowheadsSection } from './properties/ArrowSections';
import {
  ActionsSection,
  GlobalExportSection,
  LayersSection,
  OpacitySection,
} from './properties/EffectSections';

const ExportModal = dynamic(() => import('./ExportModal').then(m => m.ExportModal), { ssr: false });

interface ElementPropertiesProps {
  selectedElement: DriplElement | null;
  onUpdateElement: (element: DriplElement) => void;
  onDeleteElement?: () => void;
  onDuplicateElement?: () => void;
}

const SHAPE_PROPERTIES: Record<string, string[]> = {
  rectangle: [
    'strokeColor',
    'background',
    'strokeWidth',
    'strokeStyle',
    'sloppiness',
    'edges',
    'opacity',
    'layers',
    'actions',
  ],
  diamond: [
    'strokeColor',
    'background',
    'strokeWidth',
    'strokeStyle',
    'sloppiness',
    'edges',
    'opacity',
    'layers',
    'actions',
  ],
  ellipse: [
    'strokeColor',
    'background',
    'strokeWidth',
    'strokeStyle',
    'sloppiness',
    'opacity',
    'layers',
    'actions',
  ],
  arrow: [
    'strokeColor',
    'strokeWidth',
    'strokeStyle',
    'sloppiness',
    'arrowType',
    'arrowheads',
    'opacity',
    'layers',
    'actions',
  ],
  line: ['strokeColor', 'strokeWidth', 'strokeStyle', 'sloppiness', 'opacity', 'layers', 'actions'],
  freedraw: ['strokeColor', 'strokeWidth', 'opacity', 'layers', 'actions'],
  text: ['strokeColor', 'fontSize', 'fontFamily', 'opacity', 'layers', 'actions'],
  image: ['opacity', 'layers', 'actions'],
  frame: ['strokeColor', 'opacity', 'layers', 'actions'],
  embed: ['strokeColor', 'opacity', 'layers', 'actions'],
};

export function PropertiesPanel({
  selectedElement,
  onUpdateElement,
  onDeleteElement,
  onDuplicateElement,
}: Partial<ElementPropertiesProps> = {}) {
  const [showExportModal, setShowExportModal] = useState(false);

  const selectedIds = useCanvasStore(s => s.selectedIds);
  const elements = useCanvasStore(s => s.elements);
  const chart = useMemo(() => findEditableChart(elements, selectedIds), [elements, selectedIds]);
  const [editingChart, setEditingChart] = useState<EditableChart | null>(null);
  const [chartError, setChartError] = useState<string | null>(null);

  const [cropping, setCropping] = useState(false);
  const updateProp = (property: string, value: unknown) => {
    if (!selectedElement || !onUpdateElement) return;
    onUpdateElement({ ...selectedElement, [property]: value } as DriplElement);
  };

  const visibleProps = selectedElement ? (SHAPE_PROPERTIES[selectedElement.type] ?? []) : [];
  const showProp = (p: string) => !selectedElement || visibleProps.includes(p);

  const panelClass = 't-panel-slide';

  return (
    <div
      className={`flex flex-col gap-2 z-50 ${panelClass}`}
      data-open={selectedElement ? 'true' : 'false'}
    >
      <div
        className="p-4 rounded-xl shadow-2xl w-48 space-y-3"
        style={{
          backgroundColor: 'var(--color-panel-bg)',
          border: '1px solid var(--color-panel-border)',
        }}
      >
        {chart && (
          <button
            type="button"
            className="canvas-dialog-secondary w-full text-xs"
            onClick={() => {
              setChartError(null);
              setEditingChart(chart);
            }}
          >
            Edit chart
          </button>
        )}
        {selectedIds.size > 1 && <ArrangeSection />}
        {selectedIds.size === 1 && selectedElement && (
          <ElementNavigationSection element={selectedElement} />
        )}

        {selectedElement?.type === 'image' && (
          <>
            <button
              type="button"
              className="canvas-dialog-secondary w-full text-xs"
              onClick={() => setCropping(true)}
            >
              Crop image
            </button>
            {cropping && (
              <ImageCropModal element={selectedElement} onClose={() => setCropping(false)} />
            )}
          </>
        )}
        {selectedElement?.type === 'frame' && <FrameSection frame={selectedElement} />}
        {showProp('strokeColor') && (
          <StrokeSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('strokeColor') && showProp('background') && (
          <div className="h-px my-2" style={{ backgroundColor: 'var(--color-panel-divider)' }} />
        )}

        {showProp('background') && (
          <BackgroundSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('strokeColor') && showProp('background') && (
          <div className="h-px" style={{ backgroundColor: 'var(--color-panel-divider)' }} />
        )}

        {showProp('fontSize') && (
          <>
            <div className="h-px my-2" style={{ backgroundColor: 'var(--color-panel-divider)' }} />
            <FontSizeSection selectedElement={selectedElement} updateProp={updateProp} />
          </>
        )}

        {showProp('fontFamily') && (
          <>
            <div className="h-px my-2" style={{ backgroundColor: 'var(--color-panel-divider)' }} />
            <FontFamilySection selectedElement={selectedElement} updateProp={updateProp} />
          </>
        )}

        {showProp('strokeWidth') && (
          <StrokeWidthSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('strokeStyle') && (
          <StrokeStyleSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('sloppiness') && (
          <SloppinessSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('edges') && (
          <EdgesSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('arrowType') && (
          <ArrowTypeSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('arrowheads') && (
          <ArrowheadsSection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('opacity') && (
          <OpacitySection selectedElement={selectedElement} updateProp={updateProp} />
        )}

        {showProp('layers') && <LayersSection />}

        {showProp('actions') && (
          <ActionsSection
            onDuplicate={onDuplicateElement}
            onDelete={onDeleteElement}
            onExport={() => setShowExportModal(true)}
          />
        )}

        <SelectionUtilities />
        {!selectedElement && <GlobalExportSection onExport={() => setShowExportModal(true)} />}
      </div>

      {editingChart && (
        <PasteChartModal
          data={editingChart.definition.data}
          initialKind={editingChart.definition.kind}
          initialOptions={editingChart.definition.options}
          editing
          error={chartError}
          onClose={() => setEditingChart(null)}
          onInsert={(kind, data, options) => {
            if (kind === 'text' || !data || !options) return;
            const error = replaceChart(editingChart, { kind, data, options });
            setChartError(error);
            if (!error) setEditingChart(null);
          }}
        />
      )}
      <ExportModal isOpen={showExportModal} onClose={() => setShowExportModal(false)} />
    </div>
  );
}
