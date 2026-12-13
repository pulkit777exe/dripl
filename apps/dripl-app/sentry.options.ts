import * as Sentry from '@sentry/nextjs';
import { sentryPrivacyOptions } from './sentry.privacy';

export const sentryInitOptions: Parameters<typeof Sentry.init>[0] = {
  ...sentryPrivacyOptions,
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  enableLogs: true,
};
