'use client';

import { useMemo, useState } from 'react';
import { MAX_SCENE_ELEMENTS } from '@dripl/common';
import { useCanvasStore } from '@/lib/store';
import { MAX_MERMAID_LENGTH } from '@/lib/canvas/mermaid-flowchart';
import { mermaidDiagramElements } from '@/lib/canvas/mermaid-diagram';
import { ScenePreview } from '@/components/catalogue/ScenePreview';
import { getSceneBounds } from '@/utils/export/bounds';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader } from './CanvasDialogChrome';

const EXAMPLES = {
  Flowchart:
    'flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Publish]\n  B -->|No| D[Review]',
  Styled:
    'flowchart LR\n  subgraph Work[Workspace]\n    direction TB\n    A[Draft]:::accent --> B{Review}\n  end\n  B -.-> C[Publish]\n  classDef accent fill:#dbeafe,stroke:#4263eb,stroke-width:3px\n  linkStyle 1 stroke:#087f5b',
  Sequence:
    'sequenceDiagram\n  participant A as Client\n  participant B as Server\n  A->>B: Request\n  B-->>A: Response',
  'Sequence fragment':
    'sequenceDiagram\n  autonumber\n  participant A as Client\n  participant B as Server\n  A->>+B: Request\n  alt Authorized\n    B-->>A: Response\n  else Rejected\n    Note over A,B: Try again\n  end\n  B-->>-A: Done',
  Class:
    'classDiagram\n  class Vehicle {\n    +String name\n    +move()\n  }\n  Vehicle <|-- Bicycle',
  ER: 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  CUSTOMER {\n    int id PK\n    string name\n  }\n  ORDER {\n    int id PK\n    int customer_id FK\n  }',
  State: 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Working: Start\n  Working --> Idle: Finish',
};

export function MermaidImportModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const readOnly = useCanvasStore(state => state.readOnly);
  const preview = useMemo(() => {
    if (!source.trim()) return { elements: [], error: '' };
    try {
      return { elements: mermaidDiagramElements(source), error: '' };
    } catch (reason) {
      return { elements: [], error: reason instanceof Error ? reason.message : 'Invalid diagram.' };
    }
  }, [source]);
  if (!isOpen) return null;

  function insert(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const store = useCanvasStore.getState();
      if (store.readOnly) throw new Error('This canvas is view-only.');
      const existing = store.elements.filter(element => !element.isDeleted);
      const bounds = getSceneBounds(existing);
      const diagram = mermaidDiagramElements(source);
      const diagramBounds = getSceneBounds(diagram);
      const offsetX = (existing.length ? bounds.maxX + 120 : 0) - diagramBounds.minX;
      const offsetY = (existing.length ? bounds.minY : 0) - diagramBounds.minY;
      const elements = diagram.map(element => ({
        ...element,
        x: element.x + offsetX,
        y: element.y + offsetY,
      }));
      if (store.elements.length + elements.length > MAX_SCENE_ELEMENTS)
        throw new Error('This diagram would exceed the canvas element limit.');
      store.addElements(elements);
      store.setSelectedIds(new Set(elements.map(element => element.id)));
      store.setActiveTool('select');
      window.dispatchEvent(
        new CustomEvent('dripl:fit-elements', {
          detail: { elementIds: elements.map(element => element.id) },
        })
      );
      setSource('');
      setError('');
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not import the diagram.');
    }
  }

  return (
    <CanvasModal
      onClose={onClose}
      labelledBy="mermaid-import-title"
      contentClassName="w-full max-w-xl rounded-xl shadow-xl bg-[var(--color-panel-bg)] border border-[var(--color-panel-border)]"
    >
      <CanvasDialogHeader
        id="mermaid-import-title"
        title="Mermaid to Dripl"
        closeLabel="Close Mermaid import"
        onClose={onClose}
      />

      <form onSubmit={insert} className="space-y-4 p-5">
        <p className="text-sm opacity-80">
          Import flowcharts, sequence diagrams, state diagrams, class diagrams and ER models as
          editable elements.
        </p>
        <label className="block text-sm font-medium">
          Mermaid source
          <textarea
            data-autofocus
            value={source}
            onChange={event => {
              setSource(event.target.value);
              setError('');
            }}
            maxLength={MAX_MERMAID_LENGTH}
            rows={9}
            placeholder={EXAMPLES.Flowchart}
            spellCheck={false}
            className="mt-2 block w-full resize-y rounded-lg border border-[var(--color-panel-border)] bg-transparent p-3 font-mono text-sm"
          />
        </label>
        {preview.elements.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            <ScenePreview elements={preview.elements} />
          </div>
        )}
        {(error || preview.error) && (
          <p role="alert" className="text-sm text-error">
            {error || preview.error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="text-sm text-muted-foreground">
            Example
            <select
              className="ml-2 rounded-lg border border-border bg-card p-2 text-sm"
              value=""
              onChange={event => {
                const example = EXAMPLES[event.target.value as keyof typeof EXAMPLES];
                if (example) {
                  setSource(example);
                  setError('');
                }
              }}
            >
              <option value="">Choose…</option>
              {Object.keys(EXAMPLES).map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="canvas-dialog-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={readOnly || !preview.elements.length}
              className="canvas-dialog-primary"
            >
              Insert diagram
            </button>
          </div>
        </div>
      </form>
    </CanvasModal>
  );
}
