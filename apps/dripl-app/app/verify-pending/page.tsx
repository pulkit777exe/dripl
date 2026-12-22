'use client';

import { useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { useAuth } from '../context/AuthContext';

function VerifyPendingContent() {
  const searchParams = useSearchParams();
  const email = searchParams.get('email') || '';
  const { resendVerification } = useAuth();

  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleResend = async () => {
    if (!email) {
      setError('Email is required');
      return;
    }

    setLoading(true);
    setError('');
    setMessage('');

    try {
      await resendVerification(email);
      setMessage('Verification email sent! Please check your inbox.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to resend email');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Verify your email" subtitle="We've sent a verification email to your inbox.">
      {error && (
        <div className="mb-4 rounded-md border border-[#E8462A]/20 bg-accent px-3 py-2.5 text-[13px] text-error">
          {error}
        </div>
      )}

      {message && (
        <div className="mb-4 rounded-md border border-success-border/20 bg-success-bg px-3 py-2.5 text-[13px] text-success">
          {message}
        </div>
      )}

      {email && (
        <div className="mb-6 text-center">
          <p className="text-[14px] text-muted-foreground">
            Sent to: <span className="font-medium text-foreground">{email}</span>
          </p>
        </div>
      )}

      <button
        onClick={handleResend}
        disabled={loading || !email}
        className="w-full rounded-md border border-border bg-card px-4 py-2 text-[14px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
      >
        {loading ? 'Sending...' : 'Resend verification email'}
      </button>

      <p className="mt-6 text-center text-[13px] text-muted-foreground">
        Already verified?{' '}
        <Link
          href="/login"
          className="font-medium text-foreground underline underline-offset-2 hover:text-tool-active-text"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}

export default function VerifyPendingPage(): React.ReactNode {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-background">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-border border-t-[#E8462A]" />
        </div>
      }
    >
      <VerifyPendingContent />
    </Suspense>
  );
}
