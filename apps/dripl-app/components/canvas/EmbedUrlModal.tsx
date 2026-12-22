'use client';

import { useState, useEffect } from 'react';
import { ExternalLink } from 'lucide-react';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import { CanvasModal } from './CanvasModal';
import { CanvasDialogHeader } from './CanvasDialogChrome';
import { isSafeHttpUrl } from '@/utils/export/normalize';

interface EmbedUrlModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (url: string, title?: string) => void;
}

export function EmbedUrlModal({ isOpen, onClose, onSubmit }: EmbedUrlModalProps) {
  const { animState, modalState, isVisible } = useModalAnimation(isOpen);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (animState === 'closed') {
      setUrl('');
      setTitle('');
      setError('');
    }
  }, [animState]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      setError('Please enter a URL');
      return;
    }

    const candidate = url.trim();
    if (candidate.length > 2048 || !isSafeHttpUrl(candidate)) {
      setError('Enter a valid HTTP or HTTPS URL.');
      return;
    }
    onSubmit(candidate, title.trim() || undefined);
    onClose();
  };

  if (!isVisible) return null;

  return (
    <CanvasModal
      className={modalState}
      onClose={onClose}
      labelledBy="embed-url-title"
      contentClassName="w-full max-w-md rounded-xl shadow-lg"
      contentStyle={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
    >
      <CanvasDialogHeader
        id="embed-url-title"
        title="Add web link"
        closeLabel="Close web link dialog"
        onClose={onClose}
      />
      <div className="p-5">
        <p className="text-[13px] mb-4" style={{ color: 'var(--color-panel-text)' }}>
          Draw a link card on the canvas. Double-click the card to open the website.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label
              htmlFor="web-link-url"
              className="text-[11px] font-semibold uppercase tracking-wider block mb-1"
              style={{ color: 'var(--color-panel-text)' }}
            >
              URL
            </label>
            <input
              id="web-link-url"
              type="url"
              maxLength={2048}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'web-link-error' : undefined}
              value={url}
              onChange={e => {
                setUrl(e.target.value);
                setError('');
              }}
              placeholder="https://example.com"
              className="w-full min-h-11 rounded-lg px-3 py-2.5 text-base sm:text-sm t-theme focus-visible:ring-2 focus-visible:ring-ring/50"
              style={{
                backgroundColor: 'var(--color-panel-bg)',
                border: `1px solid ${error ? 'var(--color-action)' : 'var(--color-border)'}`,
                color: 'var(--color-panel-text)',
              }}
              data-autofocus
            />
            {error && (
              <p
                id="web-link-error"
                role="alert"
                className="text-[11px] mt-1"
                style={{ color: 'var(--color-action-text)' }}
              >
                {error}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="web-link-title"
              className="text-[11px] font-semibold uppercase tracking-wider block mb-1"
              style={{ color: 'var(--color-panel-text)' }}
            >
              Title (optional)
            </label>
            <input
              id="web-link-title"
              type="text"
              maxLength={500}
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="My Website"
              className="w-full min-h-11 rounded-lg px-3 py-2.5 text-base sm:text-sm t-theme focus-visible:ring-2 focus-visible:ring-ring/50"
              style={{
                backgroundColor: 'var(--color-panel-bg)',
                border: '1px solid var(--color-panel-border)',
                color: 'var(--color-panel-text)',
              }}
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-11 py-2.5 rounded-lg text-sm font-medium transition-colors"
              style={{
                backgroundColor: 'var(--color-secondary)',
                color: 'var(--color-panel-text)',
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 min-h-11 py-2.5 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-1.5"
              style={{ backgroundColor: 'var(--color-action)', color: '#ffffff' }}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Place link
            </button>
          </div>
        </form>
      </div>
    </CanvasModal>
  );
}
