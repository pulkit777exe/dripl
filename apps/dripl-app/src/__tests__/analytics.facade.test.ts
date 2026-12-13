import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAnalyticsConsent,
  resetAnalyticsConsent,
  trackCollaborationEvent,
  trackEvent,
  trackExportEvent,
  trackNavigationEvent,
  trackUIAction,
} from '@/utils/analytics';

const CONSENT_KEY = 'dripl-cookie-consent';
const ENDPOINT = 'https://ingest.example/v1/events';

function setLocation(pathname: string): void {
  const origin = 'https://app.dripl.test';
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { href: `${origin}${pathname}`, origin, pathname, search: '', hash: '' },
  });
}

function deliveredPayload(fetchMock: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const body = fetchMock.mock.calls.at(-1)?.[1]?.body;
  expect(typeof body).toBe('string');
  return JSON.parse(String(body)) as Record<string, unknown>;
}

function withoutWindow<T>(body: () => T): T {
  const original = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  try {
    return body();
  } finally {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: original,
    });
  }
}

describe('analytics — consent gate', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let beaconMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('NEXT_PUBLIC_ANALYTICS_ENDPOINT', ENDPOINT);
    vi.clearAllMocks();

    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    beaconMock = vi.fn().mockReturnValue(false);
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: beaconMock,
    });

    window.localStorage.clear();
    setLocation('/dashboard');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.removeItem(CONSENT_KEY);
  });

  it('treats a missing window as no consent, and delivers nothing', () => {
    const consented = withoutWindow(() => getAnalyticsConsent());
    expect(consented).toBe(false);

    expect(() => withoutWindow(() => trackEvent('canvas', 'element-created'))).not.toThrow();

    expect(beaconMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports consent again once the window is back, so the guard is not just always false', () => {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: true }));
    expect(getAnalyticsConsent()).toBe(true);

    window.localStorage.removeItem(CONSENT_KEY);
    expect(getAnalyticsConsent()).toBe(false);
  });

  it('treats a consent record with no `accepted` key as consent withheld', () => {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ timestamp: 1 }));
    expect(getAnalyticsConsent()).toBe(false);

    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: null }));
    expect(getAnalyticsConsent()).toBe(false);

    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: 'yes' }));
    expect(getAnalyticsConsent()).toBe(true);
  });

  it('rejects a consent record that is not JSON at all', () => {
    window.localStorage.setItem(CONSENT_KEY, 'accepted');
    expect(getAnalyticsConsent()).toBe(false);
  });

  it('honours withdrawal through resetAnalyticsConsent', () => {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: true }));
    expect(getAnalyticsConsent()).toBe(true);

    resetAnalyticsConsent();
    expect(getAnalyticsConsent()).toBe(false);

    trackEvent('canvas', 'after-withdrawal');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('analytics — category facade', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('NEXT_PUBLIC_ANALYTICS_ENDPOINT', ENDPOINT);
    vi.clearAllMocks();

    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue(false),
    });

    window.localStorage.clear();
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: true }));
    setLocation('/dashboard');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.removeItem(CONSENT_KEY);
  });

  function expectOneEventUnder(
    category: string,
    action: string,
    emit: () => void,
    options?: { label?: string; value?: number }
  ): void {
    emit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const expected: Record<string, unknown> = { type: 'analytics', category, action };
    if (options?.label !== undefined) expected.label = options.label;
    if (options?.value !== undefined) expected.value = options.value;
    expect(deliveredPayload(fetchMock)).toMatchObject(expected);
  }

  it('files a navigation event under navigation', () => {
    expectOneEventUnder('navigation', 'opened', () => trackNavigationEvent('opened'));
  });

  it('files a collaboration event under collaboration', () => {
    expectOneEventUnder('collaboration', 'peer-joined', () =>
      trackCollaborationEvent('peer-joined')
    );
  });

  it('files an export event under export, and carries its label and value', () => {
    expectOneEventUnder(
      'export',
      'png',
      () => trackExportEvent('png', { label: 'canvas-1', value: 3 }),
      { label: 'canvas-1', value: 3 }
    );
  });

  it('files a UI action under ui', () => {
    expectOneEventUnder('ui', 'toolbar-opened', () => trackUIAction('toolbar-opened'));
  });

  it('sends no more than one event per wrapper call', () => {
    trackUIAction('one');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('analytics — sensitive path segments', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('NEXT_PUBLIC_ANALYTICS_ENDPOINT', ENDPOINT);
    vi.clearAllMocks();

    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'sendBeacon', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue(false),
    });

    window.localStorage.clear();
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify({ accepted: true }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    window.localStorage.removeItem(CONSENT_KEY);
  });

  it.each(['verify-email', 'reset-password', 'share', 'file', 'canvas'])(
    'redacts the opaque id on a /%s path',
    segment => {
      const secret = 'AbCdEf0123456789XYZ';
      setLocation(`/${segment}/${secret}`);

      trackEvent('navigation', 'opened');

      const path = deliveredPayload(fetchMock).path;
      expect(path).toBe(`https://app.dripl.test/${segment}/:token`);
      expect(String(path)).not.toContain(secret);
    }
  );

  it('leaves a sensitive segment with no id alone, because there is nothing to redact', () => {
    setLocation('/share');

    trackEvent('navigation', 'opened');

    expect(deliveredPayload(fetchMock).path).toBe('https://app.dripl.test/share');
  });
});
