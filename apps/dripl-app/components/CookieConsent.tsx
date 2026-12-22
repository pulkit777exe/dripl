'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Cookie, Settings } from 'lucide-react';
import { useModalAnimation } from '@/hooks/useModalAnimation';

const COOKIE_CONSENT_KEY = 'dripl-cookie-consent';

const OPEN_PREFERENCES_EVENT = 'dripl:open-cookie-preferences';

interface CookieConsentState {
  accepted: boolean;
  timestamp?: number;
  preferences?: {
    necessary: boolean;
    analytics: boolean;
    marketing: boolean;
  };
}

const DEFAULT_PREFERENCES = {
  necessary: true,
  analytics: false,
  marketing: false,
};

export default function CookieConsent() {
  const [showConsent, setShowConsent] = useState(false);
  const [showPreferences, setShowPreferences] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);

  const { modalState, isVisible } = useModalAnimation(showPreferences);

  useEffect(() => {
    setIsMounted(true);
    const stored = localStorage.getItem(COOKIE_CONSENT_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as CookieConsentState;
      if (parsed.preferences) {
        setPreferences(parsed.preferences);
      }
    } else {
      setShowConsent(true);
    }
  }, []);

  useEffect(() => {
    const onOpenPreferences = () => {
      setShowPreferences(true);
    };

    window.addEventListener(OPEN_PREFERENCES_EVENT, onOpenPreferences);
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, onOpenPreferences);
  }, []);

  if (!isMounted) return null;

  const handleAccept = () => {
    const consentState: CookieConsentState = {
      accepted: true,
      timestamp: Date.now(),
      preferences: { necessary: true, analytics: true, marketing: true },
    };
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(consentState));
    setShowConsent(false);
  };

  const handleDismiss = () => {
    setShowConsent(false);
  };

  const handleOpenPreferences = () => {
    setShowPreferences(true);
  };

  const handleClosePreferences = () => {
    setShowPreferences(false);
  };

  const handleSavePreferences = () => {
    const consentState: CookieConsentState = {
      accepted: preferences.analytics || preferences.marketing,
      timestamp: Date.now(),
      preferences,
    };
    localStorage.setItem(COOKIE_CONSENT_KEY, JSON.stringify(consentState));
    setShowConsent(false);
    setShowPreferences(false);
  };

  const handleTogglePreference = (key: keyof typeof preferences) => {
    if (key === 'necessary') return;
    setPreferences(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const preferencesModal = isVisible ? (
    <div
      className={`fixed inset-0 z-400 flex items-center justify-center p-4 backdrop-blur-sm pointer-events-auto t-modal ${modalState}`}
      style={{ backgroundColor: 'rgba(26, 25, 23, 0.6)' }}
      onClick={handleClosePreferences}
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-lg max-h-[85vh] overflow-y-auto"
        role="dialog"
        aria-labelledby="cookie-preferences-title"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <Settings className="size-5 text-tool-active-text" />
            <h3 id="cookie-preferences-title" className="text-[15px] font-semibold text-foreground">
              Cookie Preferences
            </h3>
          </div>
          <button
            onClick={handleClosePreferences}
            className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-secondary"
            aria-label="Close cookie preferences"
          >
            <X size={14} />
          </button>
        </div>

        <p className="mb-4 text-[13px] text-muted-foreground">
          Manage your cookie preferences. Necessary cookies are required for the site to function.
        </p>

        <div className="space-y-3">
          {[
            {
              key: 'necessary' as const,
              label: 'Necessary',
              description: 'Required for the website to function',
            },
            {
              key: 'analytics' as const,
              label: 'Analytics',
              description: 'Help us understand how visitors interact',
            },
            {
              key: 'marketing' as const,
              label: 'Marketing',
              description: 'Used to track visitors across websites',
            },
          ].map(({ key, label, description }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <div className="text-[13px] font-medium text-foreground">{label}</div>
                <div className="text-[11px] text-muted-foreground">{description}</div>
              </div>
              <button
                onClick={() => handleTogglePreference(key)}
                disabled={key === 'necessary'}
                role="switch"
                aria-label={label}
                aria-checked={preferences[key]}
                className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
                style={{
                  backgroundColor: preferences[key]
                    ? 'var(--color-action)'
                    : 'var(--color-secondary)',
                  opacity: key === 'necessary' ? 0.5 : 1,
                  cursor: key === 'necessary' ? 'not-allowed' : 'pointer',
                }}
              >
                <span
                  className="absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: preferences[key] ? 'translateX(18px)' : 'translateX(2px)',
                  }}
                />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-5 flex justify-end gap-3">
          <button
            onClick={handleClosePreferences}
            className="rounded-md px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:bg-secondary"
          >
            Cancel
          </button>
          <button
            onClick={handleSavePreferences}
            className="rounded-md bg-action px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-action-hover"
          >
            Save Preferences
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <>
      {showConsent && (
        <div className="fixed inset-x-4 bottom-4 z-400 max-w-sm sm:bottom-5 sm:left-5">
          <div className="rounded-xl border border-border bg-card p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
                <Cookie className="size-5 text-tool-active-text" />
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h4 className="text-[14px] font-semibold text-foreground">Cookie Notice</h4>
                  <button
                    onClick={handleDismiss}
                    className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-secondary"
                    aria-label="Dismiss cookie notice"
                  >
                    <X size={14} />
                  </button>
                </div>

                <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
                  We use cookies to enhance your experience.{' '}
                  <button
                    onClick={handleOpenPreferences}
                    className="font-medium text-foreground underline underline-offset-2"
                  >
                    Manage preferences
                  </button>
                  .
                </p>

                <div className="mt-4 flex items-center justify-end gap-3">
                  <button
                    onClick={handleAccept}
                    className="rounded-lg bg-action px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-action-hover"
                    aria-label="Accept cookies"
                  >
                    Accept All
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {preferencesModal && createPortal(preferencesModal, document.body)}
    </>
  );
}
