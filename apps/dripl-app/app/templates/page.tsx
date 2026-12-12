'use client';

import { useState } from 'react';
import { ArrowUpRight, Download } from 'lucide-react';
import { CatalogueHeader } from '@/components/catalogue/CatalogueHeader';
import { ScenePreview } from '@/components/catalogue/ScenePreview';
import { useCreateCatalogueCanvas } from '@/hooks/useCreateCatalogueCanvas';
import { CANVAS_TEMPLATES } from '@/lib/canvas-catalogue';
import { downloadBlob, exportToDripl } from '@/utils/export';

const CATEGORIES = ['All', 'Basic', 'Diagrams', 'Design', 'Planning', 'Meetings'];

export default function TemplatesPage() {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const { createCanvas, pendingId, loading, error } = useCreateCatalogueCanvas('/templates');

  const query = search.trim().toLowerCase();
  const templates = CANVAS_TEMPLATES.filter(
    template =>
      (category === 'All' || template.category === category) &&
      `${template.name} ${template.description}`.toLowerCase().includes(query)
  );

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <CatalogueHeader
        title="Templates"
        description="Create a new saved canvas from a starter or download a .dripl file to use locally."
        navigation={{ href: '/library', label: 'Shape library' }}
      />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div role="group" aria-label="Template categories" className="flex flex-wrap gap-2">
            {CATEGORIES.map(label => (
              <button
                key={label}
                type="button"
                aria-pressed={category === label}
                className="min-h-11 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary aria-pressed:bg-secondary aria-pressed:font-semibold"
                onClick={() => setCategory(label)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            type="search"
            aria-label="Search templates"
            placeholder="Search templates..."
            value={search}
            onChange={event => setSearch(event.target.value)}
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm sm:w-56"
          />
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-destructive p-3 text-sm">
            {error}
          </p>
        )}
        {templates.length === 0 && (
          <p role="status" className="py-10 text-sm text-muted-foreground">
            No templates found matching your search.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map(template => (
            <article
              key={template.id}
              aria-label={template.name}
              className="overflow-hidden rounded-xl border border-border bg-card"
            >
              <ScenePreview elements={template.elements} />
              <div className="space-y-3 p-4">
                <div>
                  <h2 className="font-semibold">{template.name}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{template.description}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Use ${template.name} template`}
                    disabled={loading || pendingId !== null}
                    onClick={() => void createCanvas(template.id, template.name, template.elements)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
                  >
                    {pendingId === template.id ? 'Creating…' : 'Use template'}
                    <ArrowUpRight aria-hidden="true" size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Download ${template.name}`}
                    onClick={() =>
                      downloadBlob(exportToDripl(template.elements), `${template.id}.dripl`)
                    }
                    className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-secondary"
                  >
                    <Download aria-hidden="true" size={16} />
                    Download
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
