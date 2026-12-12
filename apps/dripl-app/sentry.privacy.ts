import type * as Sentry from '@sentry/nextjs';
import { redactTelemetryLocation } from './lib/telemetry-location';

type Options = NonNullable<Parameters<typeof Sentry.init>[0]>;
type PrivacyOptions = Required<
  Pick<
    Options,
    | 'dataCollection'
    | 'beforeBreadcrumb'
    | 'beforeSend'
    | 'beforeSendTransaction'
    | 'beforeSendSpan'
    | 'beforeSendLog'
  >
>;
type ErrorEvent = Parameters<NonNullable<Options['beforeSend']>>[0];
type TransactionEvent = Parameters<NonNullable<Options['beforeSendTransaction']>>[0];
type Breadcrumb = Parameters<NonNullable<Options['beforeBreadcrumb']>>[0];

const URL_FIELDS = new Set([
  'url',
  'from',
  'to',
  'referrer',
  'referer',
  'request_path',
  'http.url',
  'http.target',
  'url.full',
  'url.path',
  'sentry.route',
]);
const PRIVATE_FIELDS = new Set(['http.query', 'http.fragment', 'url.query', 'url.fragment']);

function scrubLocationFields(data: Record<string, unknown> | undefined): void {
  if (!data) return;

  for (const [name, value] of Object.entries(data)) {
    const key = name.toLowerCase();
    if (PRIVATE_FIELDS.has(key) || /^http\.(?:request|response)\.header\./.test(key)) {
      delete data[name];
    } else if (URL_FIELDS.has(key) && typeof value === 'string') {
      data[name] = redactTelemetryLocation(value);
    }
  }
}

function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  scrubLocationFields(breadcrumb.data);
  return breadcrumb;
}

function scrubEvent<T extends ErrorEvent | TransactionEvent>(event: T): T {
  if (event.request) {
    event.request = {
      method: event.request.method,
      url: redactTelemetryLocation(event.request.url),
    };
  }
  if (event.transaction) event.transaction = redactTelemetryLocation(event.transaction);
  scrubLocationFields(event.contexts?.nextjs);
  scrubLocationFields(event.contexts?.trace?.data);
  event.breadcrumbs?.forEach(scrubBreadcrumb);
  return event;
}

export const sentryPrivacyOptions: PrivacyOptions = {
  dataCollection: { cookies: false, httpBodies: [], httpHeaders: false, urlQueryParams: false },
  beforeBreadcrumb: scrubBreadcrumb,
  beforeSend: scrubEvent,
  beforeSendTransaction: scrubEvent,
  beforeSendSpan(span) {
    if (span.description) span.description = redactTelemetryLocation(span.description);
    scrubLocationFields(span.data);
    return span;
  },
  beforeSendLog(log) {
    scrubLocationFields(log.attributes);
    return log;
  },
};
