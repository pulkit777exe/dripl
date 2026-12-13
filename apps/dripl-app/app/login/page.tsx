'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { authReturnPath } from '@/lib/auth-return-path';
import { AuthShell } from '@/components/auth/AuthShell';
import {
  authFieldClassName,
  authLabelClassName,
  authSubmitClassName,
  GoogleAuthLink,
} from '@/components/auth/AuthControls';
import { useAuth } from '../context/AuthContext';
import { InlineError } from '@/components/ui/ErrorState';

/** Human-readable text for the ?error= codes set by the auth callback routes. */
function loginErrorMessage(code: string): string {
  switch (code) {
    case 'oauth_not_configured':
      return 'Google sign-in is not configured on this server. Contact the administrator.';
    case 'token_exchange_failed':
      return 'Google sign-in failed during token exchange. Please try again.';
    case 'google_unavailable':
      return 'Google sign-in is temporarily unavailable. Try again or sign in with email.';
    case 'google_rate_limited':
      return 'Too many sign-in attempts. Wait a moment and try again.';
    case 'google_access_denied':
      return 'Google sign-in was cancelled. You can try again or sign in with email.';
    case 'auth_failed':
      return 'Google sign-in failed while creating your session. Please try again.';
    case 'invalid_state':
      return 'Your sign-in session expired. Please try signing in again.';
    case 'missing_code':
      return 'Google did not return an authorization code. Please try signing in again.';
    default:
      if (code.startsWith('google_'))
        return 'Google declined the sign-in request. Please try again.';
      return 'Sign-in failed. Please try again.';
  }
}

export default function LoginPage(): React.ReactNode {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ReactNode>('');
  const [callbackError, setCallbackError] = useState('');
  const [loading, setLoading] = useState(false);
  // A ref, not the `loading` state, closes the double-submit window. `disabled`
  // is not in the DOM until React re-renders, and inside one batch the second
  // `handleSubmit` still closes over `loading === false` -- so a state guard is
  // inert by construction and two submits in the same tick fire two sign-in
  // requests. `DashboardFiles` already uses this shape. Released in the `finally`
  // so one failure does not wedge the form.
  const inFlightRef = useRef(false);
  const router = useRouter();
  const { login } = useAuth();
  const [nextPath, setNextPath] = useState('/dashboard');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNextPath(authReturnPath(params.get('next')));
    // OAuth and auth failures redirect back here with ?error=<code> but
    // otherwise fail silently. Surface them so a failed login is diagnosable
    // without opening devtools.
    const errorParam = params.get('error');
    if (errorParam) {
      setCallbackError(loginErrorMessage(errorParam));
    }
  }, []);

  const handleSubmit = async (event?: React.FormEvent) => {
    // Latched before the first await, so a second submit in the same tick
    // returns instead of racing a duplicate registration or sign-in.
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (event) event.preventDefault();
    setError('');
    setCallbackError('');
    setLoading(true);

    try {
      await login(email, password);
      router.replace(nextPath);
    } catch (err: unknown) {
      // Non-enumerating login: the server answers the same 401
      // INVALID_CREDENTIALS for unknown, unverified, and wrong-password, so
      // there is no pending-verification branch here. Every refusal renders as
      // generic text with no resend link (the pre-change wire revealed pending
      // accounts via NEEDS_VERIFICATION and this page linked to verify-pending).
      const errorMessage = err instanceof Error ? err.message : 'Failed to login';
      setError(errorMessage);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back!"
      subtitle="Sign in to pick up where you left off."
      isError={!!(error || callbackError)}
    >
      {callbackError && <InlineError message={callbackError} className="mb-4" />}
      {error && (
        <InlineError
          // Passed through as-is. This used to collapse to
          // `typeof error === 'string' ? error : 'An error occurred'`, which threw
          // away the node built above. `InlineError` renders a node.
          message={error}
          onRetry={async () => {
            setError('');
            await handleSubmit();
          }}
          className="mb-4"
        />
      )}

      <GoogleAuthLink href={`/api/auth/google?next=${encodeURIComponent(nextPath)}`} />

      <form onSubmit={handleSubmit} className="space-y-3">
        <label htmlFor="login-email" className={authLabelClassName}>
          Email address
        </label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={event => setEmail(event.target.value)}
          placeholder="Enter your email"
          className={authFieldClassName}
          required
        />
        <label htmlFor="login-password" className={authLabelClassName}>
          Password
        </label>
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={event => setPassword(event.target.value)}
          placeholder="Password"
          className={authFieldClassName}
          required
        />
        <div className="flex justify-end">
          <Link
            href="/forgot-password"
            className="text-sm text-(--color-muted-foreground) underline underline-offset-4 hover:text-(--color-foreground)"
          >
            Forgot password?
          </Link>
        </div>
        <button type="submit" disabled={loading} className={authSubmitClassName}>
          {loading ? (
            <>
              <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full motion-safe:animate-spin" />
              Signing in...
            </>
          ) : (
            'Sign in with email'
          )}
        </button>
      </form>

      <p className="mt-6 border-t border-(--color-border) pt-5 text-center text-sm text-(--color-muted-foreground)">
        Don&apos;t have an account?{' '}
        <Link
          href="/signup"
          className="font-semibold text-(--color-foreground) underline underline-offset-4"
        >
          Sign up
        </Link>
      </p>
    </AuthShell>
  );
}
