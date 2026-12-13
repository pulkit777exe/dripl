import { logInfo } from '@dripl/common';
import { redactTelemetryPath } from '@/lib/telemetry-location';

type EventCategory =
  'canvas' | 'actions' | 'auth' | 'export' | 'navigation' | 'collaboration' | 'ui';

interface AnalyticsEvent {
  category: EventCategory;
  action: string;
  label?: string;
  value?: number;
  timestamp: number;
  userAgent?: string;
  path?: string;
}

function isAnalyticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;

  try {
    const consent = localStorage.getItem('dripl-cookie-consent');
    if (!consent) return false;
    const parsed = JSON.parse(consent);
    return !!parsed.accepted;
  } catch {
    return false;
  }
}

function safeLocation(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const { origin, pathname } = window.location;
  return `${origin}${redactTelemetryPath(pathname)}`;
}

function deliver(event: AnalyticsEvent): void {
  logInfo(JSON.stringify({ type: 'analytics', ...event }));

  const endpoint = process.env.NEXT_PUBLIC_ANALYTICS_ENDPOINT;
  if (!endpoint) return;

  const body = JSON.stringify({ type: 'analytics', ...event });
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const queued = navigator.sendBeacon(endpoint, new Blob([body], { type: 'application/json' }));
      if (queued) return;
    }
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export function trackEvent(
  category: EventCategory,
  action: string,
  options?: {
    label?: string;
    value?: number;
  }
): void {
  if (!isAnalyticsEnabled()) {
    return;
  }

  const event: AnalyticsEvent = {
    category,
    action,
    label: options?.label,
    value: options?.value,
    timestamp: Date.now(),
    path: safeLocation(),
  };

  deliver(event);
}

export function trackCanvasEvent(
  action: string,
  options?: { label?: string; value?: number }
): void {
  trackEvent('canvas', action, options);
}

export function trackAuthEvent(action: string, options?: { label?: string; value?: number }): void {
  trackEvent('auth', action, options);
}

export function trackExportEvent(
  action: string,
  options?: { label?: string; value?: number }
): void {
  trackEvent('export', action, options);
}

export function trackNavigationEvent(
  action: string,
  options?: { label?: string; value?: number }
): void {
  trackEvent('navigation', action, options);
}

export function trackCollaborationEvent(
  action: string,
  options?: { label?: string; value?: number }
): void {
  trackEvent('collaboration', action, options);
}

export function trackUIAction(action: string, options?: { label?: string; value?: number }): void {
  trackEvent('ui', action, options);
}

export function getAnalyticsConsent(): boolean {
  return isAnalyticsEnabled();
}

export function resetAnalyticsConsent(): void {
  localStorage.removeItem('dripl-cookie-consent');
}
