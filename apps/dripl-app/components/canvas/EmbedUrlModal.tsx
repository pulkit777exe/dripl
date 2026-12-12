'use client';

import { useState, useEffect } from 'react';
import { Globe, X, ExternalLink } from 'lucide-react';
import { useModalAnimation } from '@/hooks/useModalAnimation';
import { CanvasModal } from './CanvasModal';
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

  // Reset the form once the close animation completes.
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
      contentClassName="w-full max-w-md rounded-xl shadow-lg p-5"
      contentStyle={{
        backgroundColor: 'var(--color-panel-bg)',
        border: '1px solid var(--color-panel-border)',
      }}
    >
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div
            className="h-8 w-8 rounded-lg flex items-center justify-center"
            style={{ backgroundColor: '#E8462A' }}
          >
            <Globe className="h-4 w-4" style={{ color: 'var(--color-panel-bg)' }} />
          </div>
          <h3
            id="embed-url-title"
            className="text-[15px] font-semibold"
            style={{ color: 'var(--color-panel-text)' }}
          >
            Add web link
          </h3>
        </div>
        <button
          onClick={onClose}
          aria-label="Close web link dialog"
          className="p-1 rounded-md transition-colors"
          style={{ color: 'var(--color-panel-text)' }}
        >
          <X size={18} />
        </button>
      </div>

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
            className="w-full px-3 py-2.5 rounded-md text-[14px] outline-none t-theme"
            style={{
              backgroundColor: 'var(--color-panel-bg)',
              border: `1px solid ${error ? '#E8462A' : '#E4E0D9'}`,
              color: 'var(--color-panel-text)',
            }}
            data-autofocus
          />
          {error && (
            <p
              id="web-link-error"
              role="alert"
              className="text-[11px] mt-1"
              style={{ color: '#E8462A' }}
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
            className="w-full px-3 py-2.5 rounded-md text-[14px] outline-none t-theme"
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
            className="flex-1 py-2.5 rounded-md text-[13px] font-medium transition-colors"
            style={{ backgroundColor: '#EAE6DE', color: 'var(--color-panel-text)' }}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 py-2.5 rounded-md text-[13px] font-medium transition-colors flex items-center justify-center gap-1.5"
            style={{ backgroundColor: '#E8462A', color: 'var(--color-panel-bg)' }}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Place link
          </button>
        </div>
      </form>
    </CanvasModal>
  );
}
