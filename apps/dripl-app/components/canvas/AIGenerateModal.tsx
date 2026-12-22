'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader, CanvasDialogDone } from './CanvasDialogChrome';
import { Sparkles, Loader2, AlertCircle, AlertTriangle } from 'lucide-react';
import { useCanvasStore } from '@/lib/store';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import { DriplElementSchema, type DriplElement } from '@dripl/common';
import { z } from 'zod';

interface AIGenerateModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MAX_PROMPT_LENGTH = 2_000;
const EXAMPLE_PROMPTS = [
  'A flowchart showing user authentication flow',
  'A system architecture diagram with frontend, backend, and database',
  'An ER diagram for a blog with users, posts, and comments',
  'A decision tree for customer support',
  'A mind map about project management',
];

const AIResponseSchema = z.object({
  elements: z.array(DriplElementSchema).min(1).max(100),
  warnings: z.array(z.string().max(500)).max(10).optional().default([]),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAbortError(error: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError') ||
    (isRecord(error) && error.name === 'AbortError')
  );
}

function errorMessageForResponse(status: number, payload: unknown): string {
  if (
    isRecord(payload) &&
    (payload.code === 'AI_INCOMPLETE' || payload.code === 'CONTENT_BLOCKED') &&
    typeof payload.error === 'string'
  ) {
    return payload.error;
  }
  if (status === 401) return 'Your session has expired. Sign in and try again.';
  if (status === 403) return 'This request is not allowed from the current site.';
  if (status === 429) {
    const retryAfter =
      isRecord(payload) && typeof payload.retryAfter === 'number' ? payload.retryAfter : null;
    return retryAfter && Number.isFinite(retryAfter)
      ? `AI generation is rate-limited. Try again in ${Math.max(1, Math.ceil(retryAfter))} seconds.`
      : 'AI generation is temporarily rate-limited. Please try again shortly.';
  }
  if (status === 502 || status === 503) {
    return 'The AI service is temporarily unavailable. Please try again.';
  }

  if (isRecord(payload) && typeof payload.error === 'string' && payload.error.trim()) {
    return payload.error.trim().slice(0, 300);
  }
  return 'We could not generate a diagram. Please try again.';
}

export function AIGenerateModal({ isOpen, onClose }: AIGenerateModalProps) {
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [generateSuccess, setGenerateSuccess] = useState(false);

  const addElements = useCanvasStore(state => state.addElements);
  const setSelectedIds = useCanvasStore(state => state.setSelectedIds);
  const setActiveTool = useCanvasStore(state => state.setActiveTool);
  const readOnly = useCanvasStore(state => state.readOnly);
  const aiGenerating = useCanvasStore(s => s.aiGenerating);
  const setAiGenerating = useCanvasStore(s => s.setAiGenerating);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const successRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!generateSuccess || !successRef.current) return;
    const path = successRef.current.querySelector<SVGPathElement>('svg path');
    if (path && typeof path.getTotalLength === 'function') {
      const len = Math.ceil(path.getTotalLength());
      path.style.strokeDasharray = String(len);
      path.style.strokeDashoffset = String(len);
    }
  }, [generateSuccess]);

  const clearSuccessTimer = useCallback(() => {
    if (successTimerRef.current !== null) {
      clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
  }, []);

  const cancelGeneration = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);

  const finishSuccess = () => {
    clearSuccessTimer();
    setGenerateSuccess(false);
    setWarning(null);
    setPrompt('');
    onClose();
  };

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      clearSuccessTimer();
      return;
    }

    setGenerateSuccess(false);
    setError(null);
    setWarning(null);
  }, [clearSuccessTimer, isOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      clearSuccessTimer();
    };
  }, [clearSuccessTimer]);

  useEffect(() => {
    if (readOnly && isOpen) cancelGeneration();
  }, [cancelGeneration, isOpen, readOnly]);

  const handleGenerate = async () => {
    if (readOnly) {
      setError('This canvas is view-only.');
      return;
    }
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setError('Please enter a prompt');
      return;
    }
    if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
      setError(`Prompt is too long. Maximum ${MAX_PROMPT_LENGTH} characters.`);
      return;
    }
    if (aiGenerating || inFlightRef.current) return;

    abortRef.current?.abort();
    abortRef.current = new AbortController();
    inFlightRef.current = true;
    setAiGenerating(true);
    setError(null);
    setWarning(null);

    try {
      const response = await fetch('/api/ai/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: trimmedPrompt }),
        signal: abortRef.current.signal,
      });

      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(errorMessageForResponse(response.status, payload));
      }

      const parsed = AIResponseSchema.safeParse(payload);
      if (!parsed.success) {
        throw new Error('The AI returned an invalid response. Please try again.');
      }

      const seenIds = new Set<string>();
      const generatedElements = (parsed.data.elements as DriplElement[]).filter(element => {
        if (seenIds.has(element.id)) return false;
        seenIds.add(element.id);
        return true;
      });
      if (generatedElements.length === 0) {
        throw new Error('No renderable elements were generated. Try rephrasing your prompt.');
      }

      const warnings = parsed.data.warnings;
      if (useCanvasStore.getState().readOnly) {
        throw new Error('This canvas is view-only.');
      }
      addElements(generatedElements);
      setSelectedIds(new Set(generatedElements.map(element => element.id)));
      setActiveTool('select');
      window.dispatchEvent(
        new CustomEvent('dripl:fit-elements', {
          detail: { elementIds: generatedElements.map(element => element.id) },
        })
      );
      setWarning(warnings[0] ?? null);
      setGenerateSuccess(true);
      clearSuccessTimer();
      successTimerRef.current = setTimeout(
        () => {
          successTimerRef.current = null;
          setGenerateSuccess(false);
          setWarning(null);
          onClose();
          setPrompt('');
        },
        warnings.length > 0 ? 2400 : 1200
      );
    } catch (caught: unknown) {
      if (isAbortError(caught)) return;
      setError(
        caught instanceof Error
          ? caught.message
          : 'We could not generate a diagram. Please try again.'
      );
    } finally {
      inFlightRef.current = false;
      setAiGenerating(false);
    }
  };

  const handleExampleClick = (example: string) => {
    setPrompt(example);
    setError(null);
    setWarning(null);
  };

  const { modalState, isVisible } = useModalAnimation(isOpen);

  if (generateSuccess) {
    return (
      <CanvasModal
        ariaLabel="Diagram generated"
        onClose={finishSuccess}
        closeOnBackdrop={false}
        contentClassName="max-w-sm"
      >
        <div role="status" aria-live="polite" className="p-8 flex flex-col items-center gap-3">
          <span className="t-success-check" data-state="in" aria-hidden="true" ref={successRef}>
            <svg viewBox="0 0 48 48" fill="none" width="48" height="48">
              <circle cx="24" cy="24" r="22" stroke="#22c55e" strokeWidth="4" />
              <path
                d="M16 24l6 6 10-10"
                stroke="#22c55e"
                strokeWidth="4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <p className="text-base font-semibold" style={{ color: 'var(--color-foreground)' }}>
            Diagram Generated!
          </p>
          {warning && (
            <div
              className="flex max-w-72 items-center gap-2 rounded-md px-3 py-2 text-[12px]"
              style={{
                border: '1px solid rgba(245, 158, 11, 0.4)',
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                color: 'var(--color-foreground)',
              }}
            >
              <AlertTriangle size={14} className="shrink-0" />
              <span>{warning}</span>
            </div>
          )}
        </div>
        <CanvasDialogDone onClick={finishSuccess} />
      </CanvasModal>
    );
  }

  if (!isVisible) return null;

  return (
    <CanvasModal
      className={modalState}
      onClose={cancelGeneration}
      labelledBy="ai-dialog-title"
      contentClassName="max-w-lg"
    >
      <CanvasDialogHeader
        id="ai-dialog-title"
        title="AI Diagram Generator"
        closeLabel="Close AI diagram generator"
        onClose={cancelGeneration}
      />

      <div className="p-5 space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="ai-prompt"
            className="text-[12px] font-medium"
            style={{ color: 'var(--color-muted-foreground)' }}
          >
            Describe your diagram
          </label>
          <textarea
            id="ai-prompt"
            value={prompt}
            onChange={e => {
              setPrompt(e.target.value);
              setError(null);
            }}
            placeholder="e.g., A flowchart showing the checkout process for an e-commerce site"
            className="w-full min-h-32 rounded-lg px-3 py-2 text-base sm:text-sm resize-y focus-visible:ring-2 focus-visible:ring-ring/50"
            style={{
              backgroundColor: 'var(--color-card)',
              border: '1px solid var(--color-border)',
              color: 'var(--color-foreground)',
            }}
            disabled={aiGenerating}
            maxLength={MAX_PROMPT_LENGTH}
            aria-label="Describe your diagram"
          />
          <div className="text-[11px]" style={{ color: 'var(--color-muted-foreground)' }}>
            {prompt.length}/{MAX_PROMPT_LENGTH}
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            className="text-[12px] font-medium"
            style={{ color: 'var(--color-muted-foreground)' }}
          >
            Try an example
          </label>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLE_PROMPTS.map((example, index) => (
              <button
                type="button"
                key={index}
                onClick={() => handleExampleClick(example)}
                className="min-h-9 px-3 py-1.5 text-xs rounded-full transition-colors hover:bg-secondary"
                style={{
                  backgroundColor: 'var(--color-card)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-muted-foreground)',
                }}
                disabled={aiGenerating}
              >
                {example.length > 40 ? example.slice(0, 40) + '...' : example}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-center gap-2 px-3 py-2 rounded-md text-[13px]"
            style={{
              backgroundColor: 'var(--color-error-bg)',
              border: '1px solid var(--color-error-border)',
              color: 'var(--color-error)',
            }}
          >
            <AlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div
        className="flex justify-end gap-2 px-5 py-3.5"
        style={{ borderTop: '1px solid var(--color-border)' }}
      >
        <button type="button" onClick={cancelGeneration} className="canvas-dialog-secondary">
          Cancel
        </button>
        <button
          type="button"
          onClick={handleGenerate}
          disabled={aiGenerating || !prompt.trim()}
          aria-busy={aiGenerating}
          className="canvas-dialog-primary"
        >
          {aiGenerating ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Generating...
            </>
          ) : (
            <>
              <Sparkles size={14} />
              Generate
            </>
          )}
        </button>
      </div>
    </CanvasModal>
  );
}
