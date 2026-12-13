'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AuthShell } from '@/components/auth/AuthShell';
import {
  authFieldClassName,
  authLabelClassName,
  authSubmitClassName,
  GoogleAuthLink,
} from '@/components/auth/AuthControls';
import { useAuth } from '../context/AuthContext';
import { InlineError } from '@/components/ui/ErrorState';

export default function SignupPage(): React.ReactNode {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ReactNode>('');
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const inFlightRef = useRef(false);
  const router = useRouter();
  const { signup } = useAuth();

  useEffect(() => {
    setReady(true);
  }, []);

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError('');
    setLoading(true);

    try {
      await signup(email, password, name);
      router.push('/verify-pending?email=' + encodeURIComponent(email));
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to sign up';
      setError(errorMessage);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Create your account"
      subtitle="Create an account to save boards and collaborate."
      isError={!!error}
    >
      {error && (
        <InlineError
          message={error}
          onRetry={async () => {
            setError('');
            await handleSubmit();
          }}
          className="mb-4"
        />
      )}

      <GoogleAuthLink href="/api/auth/google" />

      <form method="post" onSubmit={handleSubmit} className="space-y-3">
        <label htmlFor="signup-name" className={authLabelClassName}>
          Full name
        </label>
        <input
          id="signup-name"
          name="name"
          autoComplete="name"
          type="text"
          value={name}
          onChange={event => setName(event.target.value)}
          placeholder="Full name"
          className={authFieldClassName}
          disabled={!ready}
        />
        <label htmlFor="signup-email" className={authLabelClassName}>
          Email address
        </label>
        <input
          id="signup-email"
          name="email"
          autoComplete="email"
          type="email"
          value={email}
          onChange={event => setEmail(event.target.value)}
          placeholder="Enter your email"
          className={authFieldClassName}
          disabled={!ready}
          required
        />
        <label htmlFor="signup-password" className={authLabelClassName}>
          Password
        </label>
        <input
          id="signup-password"
          name="password"
          autoComplete="new-password"
          type="password"
          value={password}
          onChange={event => setPassword(event.target.value)}
          placeholder="Password"
          className={authFieldClassName}
          disabled={!ready}
          required
        />
        <button type="submit" disabled={!ready || loading} className={authSubmitClassName}>
          {loading ? (
            <>
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full motion-safe:animate-spin" />
              Creating account...
            </>
          ) : (
            'Sign up with email'
          )}
        </button>
      </form>

      <p className="mt-6 border-t border-(--color-border) pt-5 text-center text-sm text-(--color-muted-foreground)">
        Already have an account?{' '}
        <Link
          href="/login"
          className="font-semibold text-(--color-foreground) underline underline-offset-4"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
