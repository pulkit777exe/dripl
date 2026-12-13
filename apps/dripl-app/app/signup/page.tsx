'use client';

import { useRef, useState, type ReactNode } from 'react';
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
  const [loading, setLoading] = useState(false);
  // A ref, not the `loading` state, closes the double-submit window. `disabled` is
  // not in the DOM until React re-renders, and inside one batch the second
  // `handleSubmit` still closes over `loading === false` -- so a state guard is
  // inert by construction and two submits in the same tick fire two requests.
  // `DashboardFiles` already uses this shape. Released in the `finally` so one
  // failure does not wedge the form.
  const inFlightRef = useRef(false);
  const router = useRouter();
  const { signup } = useAuth();

  const handleSubmit = async (event?: React.FormEvent) => {
    // Latched before the first await, so a second submit in the same tick
    // returns instead of racing a duplicate registration or sign-in.
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (event) event.preventDefault();
    setError('');
    setLoading(true);

    try {
      // Non-enumerating register: the server always answers 201 with
      // pendingVerification:true (new, pending, or already-registered), so every
      // success lands on verify-pending. There is no dashboard branch and no
      // already-registered error branch (the pre-change 409 CONFLICT is gone).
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
          // Passed through as-is. This collapsed to
          // `typeof error === 'string' ? error : 'An error occurred'`, throwing away
          // any node built above. `InlineError`'s prop is `ReactNode` and renders
          // it, and `/login` had the identical defect with the identical fix.
          message={error}
          onRetry={async () => {
            setError('');
            await handleSubmit();
          }}
          className="mb-4"
        />
      )}

      <GoogleAuthLink href="/api/auth/google" />

      <form onSubmit={handleSubmit} className="space-y-3">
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
          required
        />
        <button type="submit" disabled={loading} className={authSubmitClassName}>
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
