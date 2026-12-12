'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function NewRoomForm() {
  const router = useRouter();
  const submitting = useRef(false);
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !name.trim()) return;

    submitting.current = true;
    setPending(true);
    setError(undefined);

    try {
      const response = await fetch('/api/canvas/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (response.status === 401) {
        router.push('/login?next=%2Fteams');
        return;
      }
      if (response.ok) {
        const payload = (await response.json()) as { roomId?: unknown };
        if (typeof payload.roomId !== 'string' || !payload.roomId)
          throw new Error('Missing room slug');
        router.push(`/canvas/${encodeURIComponent(payload.roomId)}`);
        return;
      }
      setError(
        response.status === 429
          ? 'Room creation is temporarily limited. Try again later.'
          : 'Could not create the room. Try again.'
      );
    } catch {
      setError('Could not create the room. Try again.');
    }
    submitting.current = false;
    setPending(false);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-7 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <label htmlFor="new-room-name" className="mb-2 block text-sm font-medium">
        Room name
      </label>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Input
          id="new-room-name"
          required
          maxLength={200}
          value={name}
          onChange={event => setName(event.target.value)}
          placeholder="Design review"
          disabled={pending}
          className="h-11"
        />
        <Button type="submit" disabled={pending || !name.trim()} className="min-h-11 shrink-0">
          <Plus aria-hidden="true" />
          {pending ? 'Creating room…' : 'Create private room'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
