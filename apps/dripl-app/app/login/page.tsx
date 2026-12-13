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
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const inFlightRef = useRef(false);
  const router = useRouter();
  const { login } = useAuth();
  const [nextPath, setNextPath] = useState('/dashboard');

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNextPath(authReturnPath(params.get('next')));
    const errorParam = params.get('error');
    if (errorParam) {
      setCallbackError(loginErrorMessage(errorParam));
    }
    setReady(true);
  }, []);

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError('');
    setCallbackError('');
    setLoading(true);

    try {
      await login(email, password);
      router.replace(nextPath);
    } catch (err: unknown) {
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
          message={error}
          onRetry={async () => {
            setError('');
            await handleSubmit();
          }}
          className="mb-4"
        />
      )}

      <GoogleAuthLink href={`/api/auth/google?next=${encodeURIComponent(nextPath)}`} />

      <form method="post" onSubmit={handleSubmit} className="space-y-3">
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
          disabled={!ready}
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
          disabled={!ready}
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
        <button type="submit" disabled={!ready || loading} className={authSubmitClassName}>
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
