import * as Sentry from '@sentry/nextjs';
import { sentryPrivacyOptions } from './sentry.privacy';

Sentry.init({
  ...sentryPrivacyOptions,
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  enableLogs: true,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
