'use client';

import { useState, useEffect } from 'react';
import { ArrowRight, PenLine } from 'lucide-react';
import { CanvasModal } from './CanvasModal';

interface NameInputModalProps {
  onSubmit: (name: string) => void;
}

export function NameInputModal({ onSubmit }: NameInputModalProps) {
  const [mounted, setMounted] = useState(false);
  const [animState, setAnimState] = useState<'opening' | 'open'>('opening');

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted) {
      const raf = requestAnimationFrame(() => setAnimState('open'));
      return () => cancelAnimationFrame(raf);
    }
  }, [mounted]);

  const [name, setName] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim() && name.trim().length <= 50) {
      onSubmit(name.trim());
    }
  };

  if (!mounted) return null;

  return (
    <CanvasModal
      className={animState === 'open' ? 'is-open' : ''}
      closeOnBackdrop={false}
      labelledBy="canvas-name-title"
      contentClassName="rounded-xl shadow-lg p-6 sm:p-7 w-full max-w-sm"
      contentStyle={{
        backgroundColor: 'var(--color-card)',
        border: '1px solid var(--color-border)',
      }}
    >
      <div className="flex items-center gap-2 mb-4 justify-center">
        <div
          className="h-8 w-8 rounded-lg flex items-center justify-center"
          style={{ backgroundColor: 'var(--color-action)' }}
        >
          <PenLine className="h-4 w-4" style={{ color: '#ffffff' }} />
        </div>
      </div>
      <h2
        id="canvas-name-title"
        className="text-xl font-pixel text-center mb-1"
        style={{ color: 'var(--color-foreground)' }}
      >
        Join the Canvas
      </h2>
      <p
        className="text-[13px] text-center mb-5"
        style={{ color: 'var(--color-muted-foreground)' }}
      >
        Enter your name to start collaborating
      </p>

      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="text"
          maxLength={50}
          aria-label="Your name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Your Name (e.g. Alice)"
          className="w-full min-h-11 rounded-lg px-3 py-2.5 text-base sm:text-sm t-theme focus-visible:ring-2 focus-visible:ring-ring/50"
          style={{
            backgroundColor: 'var(--color-card)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-foreground)',
          }}
          data-autofocus
        />

        <button
          type="submit"
          disabled={!name.trim() || name.trim().length > 50}
          className="canvas-dialog-primary w-full"
        >
          Join Room
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </form>
    </CanvasModal>
  );
}
