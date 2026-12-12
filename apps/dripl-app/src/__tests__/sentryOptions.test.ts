import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sentryPrivacyOptions } from '../../sentry.privacy';

/**
 * `sentry.options.ts` reads `process.env` at module load, which is correct — it is
 * imported by configs that `instrumentation.ts` loads before anything else runs — and
 * which means every assertion here has to re-import the module against a stubbed
 * environment rather than mutating a value it already read.
 */
async function loadOptions(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) {
    // `undefined` *deletes* the variable in vitest; passing `''` would set it to the
    // empty string, which is a different assertion entirely and the one that matters here.
    vi.stubEnv(key, value as string);
  }
  const loaded = await import('../../sentry.options');
  return loaded.sentryInitOptions;
}

describe('sentryInitOptions', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  // Regression: the sample rate was copy-pasted into both Sentry configs and drifted
  // silently. Sharing the object means one edit changes both runtimes, which is only a
  // benefit if the value is actually pinned -- otherwise "shared" just means "wrong in
  // two places at once".
  it('traces fully in development and throttles everywhere else', async () => {
    expect((await loadOptions({ NODE_ENV: 'development' })).tracesSampleRate).toBe(1.0);
    expect((await loadOptions({ NODE_ENV: 'production' })).tracesSampleRate).toBe(0.1);
  });

  // Regression: an unset `SENTRY_DSN` must reach `Sentry.init` as undefined rather than
  // as an empty string. The SDK treats `dsn: ''` as "enabled but pointed nowhere" and
  // emits no transport errors, so the app would look instrumented while sending nothing.
  it('leaves the DSN undefined when the environment has none', async () => {
    const options = await loadOptions({ SENTRY_DSN: undefined });

    expect(options.dsn).toBeUndefined();
  });

  it('passes a configured DSN through unchanged', async () => {
    const options = await loadOptions({ SENTRY_DSN: 'https://key@o0.ingest.sentry.io/1' });

    expect(options.dsn).toBe('https://key@o0.ingest.sentry.io/1');
  });

  // Regression: `enableLogs` gates console-log capture. Dropping it would not fail any
  // test that only checks initialisation happened, and the symptom is missing logs in
  // production with no error anywhere.
  it('enables log capture', async () => {
    expect((await loadOptions({ NODE_ENV: 'production' })).enableLogs).toBe(true);
  });

  it('restricts automatic HTTP data collection on the installed server and edge config', async () => {
    const options = await loadOptions({ NODE_ENV: 'production' });
    expect(options.dataCollection).toMatchObject({
      cookies: false,
      httpBodies: [],
      httpHeaders: false,
      urlQueryParams: false,
    });
  });
});

describe('Sentry telemetry privacy', () => {
  it('redacts protected request context and breadcrumb locations before sending errors', async () => {
    const event = await sentryPrivacyOptions.beforeSend(
      {
        type: undefined,
        message: 'Room could not load',
        request: {
          url: 'https://dripl.example/share/capability?token=secret#key=secret',
          method: 'GET',
          cookies: { 'dripl-session': 'secret' },
          headers: { referer: 'https://dripl.example/board/capability' },
          query_string: 'token=secret',
          data: { email: 'private@example.test' },
        },
        contexts: { nextjs: { request_path: '/board/capability?token=secret' } },
        breadcrumbs: [
          {
            category: 'navigation',
            data: { from: '/canvas?snapshot=secret', to: '/board/capability#key=secret' },
          },
        ],
      },
      {}
    );

    expect(event).toMatchObject({
      message: 'Room could not load',
      request: { url: 'https://dripl.example/share/:token', method: 'GET' },
      contexts: { nextjs: { request_path: '/board/:token' } },
      breadcrumbs: [{ category: 'navigation', data: { from: '/canvas', to: '/board/:token' } }],
    });
    expect(JSON.stringify(event)).not.toMatch(/secret|capability|private@example/);
  });

  it('retains timing and labels but redacts HTTP span URLs, header attributes and fragments', () => {
    const span = sentryPrivacyOptions.beforeSendSpan({
      description: 'GET https://api.example/api/share/capability/ws-ticket',
      span_id: 'span',
      trace_id: 'trace',
      start_timestamp: 1,
      timestamp: 2,
      data: {
        'url.full': 'https://dripl.example/api/backend/rooms/share/capability',
        'http.fragment': 'key=secret',
        'http.request.header.authorization': 'Bearer secret',
        'http.response.status_code': 200,
      },
    });

    expect(span.description).toBe('GET https://api.example/api/share/:token/ws-ticket');
    expect(span.timestamp).toBe(2);
    expect(span.data).toEqual({
      'url.full': 'https://dripl.example/api/backend/rooms/share/:token',
      'http.response.status_code': 200,
    });
  });

  it('keeps ordinary route names and authored log context while stripping referrer credentials', async () => {
    const transaction = await sentryPrivacyOptions.beforeSendTransaction(
      {
        type: 'transaction',
        transaction: '/dashboard/folders',
      },
      {}
    );
    expect(transaction?.transaction).toBe('/dashboard/folders');

    const log = sentryPrivacyOptions.beforeSendLog({
      level: 'info',
      message: 'Canvas initialized',
      attributes: {
        referrer: 'https://dripl.example/reset-password?token=secret',
        mode: 'local',
      },
    });
    expect(log).toEqual({
      level: 'info',
      message: 'Canvas initialized',
      attributes: { referrer: 'https://dripl.example/reset-password', mode: 'local' },
    });
  });
});
