'use client';

import { useEffect, useState } from 'react';
import { UserRoundPlus } from 'lucide-react';
import { apiClient, type FileRecipient } from '@/lib/api';

export function FileRecipientAccess({ fileId }: { fileId: string }) {
  const [recipients, setRecipients] = useState<FileRecipient[] | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient.listFileRecipients(fileId).then(
      response => {
        if (active) setRecipients(response.recipients);
      },
      reason => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load people.');
      }
    );
    return () => {
      active = false;
    };
  }, [fileId, retry]);

  async function grant(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !recipients || !email.trim()) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const { recipient } = await apiClient.grantFileRecipient(fileId, email.trim());
      setRecipients(previous => [
        ...(previous ?? []).filter(person => person.id !== recipient.id),
        recipient,
      ]);
      setEmail('');
      setStatus(`${recipient.email} can now view this canvas.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not grant access.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke(recipient: FileRecipient) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await apiClient.revokeFileRecipient(fileId, recipient.id);
      setRecipients(previous => (previous ?? []).filter(person => person.id !== recipient.id));
      setStatus(`Access removed for ${recipient.email}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not remove access.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-[var(--color-panel-border)] pt-4">
      <div>
        <h3 className="text-sm font-semibold">Share with people</h3>
        <p className="text-xs opacity-75">
          Give a verified Dripl account view access. The canvas appears in Shared with me.
        </p>
      </div>
      <form onSubmit={grant} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-xs font-medium">
          Recipient email
          <input
            type="email"
            required
            maxLength={254}
            value={email}
            onChange={event => setEmail(event.target.value)}
            disabled={busy}
            className="mt-1 block min-h-10 w-full rounded-lg border border-[var(--color-panel-border)] bg-transparent px-3 text-sm"
            placeholder="name@example.com"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !recipients || !email.trim()}
          className="canvas-chrome-btn flex min-h-10 items-center gap-2 px-3 text-sm disabled:opacity-50"
        >
          <UserRoundPlus size={16} /> Grant access
        </button>
      </form>
      {error && (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-xs">
          {status}
        </p>
      )}
      {recipients === null ? (
        error ? (
          <button
            type="button"
            className="text-xs underline"
            onClick={() => {
              setError('');
              setRetry(value => value + 1);
            }}
          >
            Retry loading people
          </button>
        ) : (
          <p role="status" className="text-xs opacity-75">
            Loading people…
          </p>
        )
      ) : (
        <ul aria-label="People with access" className="max-h-40 space-y-1 overflow-y-auto">
          {recipients.map(recipient => (
            <li
              key={recipient.id}
              className="flex items-center gap-2 rounded-lg border border-[var(--color-panel-border)] p-2"
            >
              <div className="min-w-0 flex-1 break-all text-xs">
                <span className="block font-medium">{recipient.name || recipient.email}</span>
                {recipient.name && <span className="opacity-75">{recipient.email}</span>}
              </div>
              <span className="shrink-0 text-xs opacity-75">View only</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void revoke(recipient)}
                aria-label={`Remove access for ${recipient.email}`}
                className="shrink-0 rounded px-2 py-1 text-xs text-error hover:underline disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
