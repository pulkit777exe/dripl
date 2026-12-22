'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { useAuth } from '../context/AuthContext';

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const { verifyEmail } = useAuth();

  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) {
      setStatus('error');
      setMessage('Invalid verification token');
      return;
    }

    const verify = async () => {
      try {
        await verifyEmail(token);
        setStatus('success');
        setMessage('Email verified successfully! You can now log in.');
      } catch (err: unknown) {
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Failed to verify email');
      }
    };

    void verify();
  }, [token, verifyEmail]);

  return (
    <AuthShell
      title={
        status === 'success'
          ? 'Email verified!'
          : status === 'error'
            ? 'Verification failed'
            : 'Verifying...'
      }
      subtitle={status === 'loading' ? 'Please wait while we verify your email.' : ''}
    >
      {status === 'loading' && (
        <div className="flex justify-center py-8">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-border border-t-[#E8462A]"></div>
        </div>
      )}

      {status === 'success' && (
        <>
          <div className="mb-4 rounded-md border border-success-border/20 bg-success-bg px-3 py-2.5 text-[13px] text-success">
            {message}
          </div>
          <Link
            href="/login"
            className="block w-full rounded-md bg-action px-4 py-2 text-center text-[14px] font-medium text-white transition-colors hover:bg-action-hover"
          >
            Go to login
          </Link>
        </>
      )}

      {status === 'error' && (
        <>
          <div className="mb-4 rounded-md border border-[#E8462A]/20 bg-accent px-3 py-2.5 text-[13px] text-error">
            {message}
          </div>
          <Link
            href="/signup"
            className="block w-full rounded-md border border-border bg-card px-4 py-2 text-center text-[14px] font-medium text-foreground transition-colors hover:bg-secondary"
          >
            Sign up again
          </Link>
        </>
      )}
    </AuthShell>
  );
}

export default function VerifyEmailPage(): React.ReactNode {
  return (
    <Suspense
      fallback={
        <div className="flex h-dvh items-center justify-center bg-background">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-border border-t-[#E8462A]" />
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
