import cookieParser from 'cookie-parser';
import compression from 'compression';
import cors from 'cors';
import express, { type Application, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import * as Sentry from '@sentry/node';
import { validateCsrfToken, generateCsrfToken } from './middlewares/csrfMiddleware';
import { authMiddleware } from './middlewares/authMiddleware';
import { getAllowedOrigins } from './lib/allowedOrigins';
import { requestClientIp } from './lib/requestClientIp';
import { sendError } from './lib/response';
import { logger } from './logger';
import { createRateLimiter } from './lib/rateLimiter';
import { resolveImageStoreConfig } from './storage';
import { authRouter } from './routes/auth';
import { createInternalRouter, wsTicketRouter } from './routes/wsTickets';
import { filesRouter } from './routes/files';
import { foldersRouter } from './routes/folders';
import { shareRouter } from './routes/share';
import { imagesRouter, imageUploadRouter } from './routes/images';
import roomRoutes from './routes/roomRoutes';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    sendDefaultPii: false,
    beforeSend(event) {
      if (event.request) event.request = { method: event.request.method };
      return event;
    },
  });
}

export const generalRateLimit = createRateLimiter({
  limit: 250,
  windowMs: 15 * 60 * 1000,
  prefix: 'dripl:http:general',
});

const authRateLimit = createRateLimiter({
  limit: 10,
  windowMs: 15 * 60 * 1000,
  prefix: 'dripl:http:auth',
});

function setRetryAfter(res: Response, resetAt: number): void {
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))));
}

const BODY_PARSER_CLIENT_ERROR_TYPES = new Set([
  'entity.parse.failed',
  'entity.too.large',
  'entity.verify.failed',
  'request.aborted',
  'request.size.invalid',
  'charset.unsupported',
  'encoding.unsupported',
  'parameters.too.many',
]);

const CORS_REJECTION_PREFIX = 'CORS: origin ';

type OperationalErrorKind = 'body_parser' | 'cors_origin';

function classifyOperationalError(error: Error): { kind: OperationalErrorKind } | null {
  const type = (error as { type?: unknown }).type;
  if (typeof type === 'string' && BODY_PARSER_CLIENT_ERROR_TYPES.has(type)) {
    return { kind: 'body_parser' };
  }
  if (error.message.startsWith(CORS_REJECTION_PREFIX)) {
    return { kind: 'cors_origin' };
  }
  return null;
}

export async function rateLimitMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // /internal/* is fail-closed behind INTERNAL_SECRET and is called by ws-server
  // for every socket join; it must never consume the public per-client budget.
  if (
    req.path === '/live' ||
    req.path === '/health' ||
    req.path === '/metrics' ||
    req.path.startsWith('/internal/')
  ) {
    next();
    return;
  }
  const identifier =
    (req as Request & { session?: { userId?: string } }).session?.userId ?? requestClientIp(req);
  const { success, remaining, resetAt } = await generalRateLimit.limit(identifier);
  if (!success) {
    setRetryAfter(res, resetAt);
    sendError(res, 429, 'RATE_LIMITED', 'Rate limit exceeded');
    return;
  }
  res.setHeader('X-RateLimit-Remaining', remaining);
  next();
}

export async function authRateLimitMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const identifier = requestClientIp(req);
  const { success, resetAt } = await authRateLimit.limit(identifier);
  if (!success) {
    setRetryAfter(res, resetAt);
    sendError(res, 429, 'RATE_LIMITED', 'Too many attempts, please try again later.');
    return;
  }
  next();
}

export const AUTH_RATE_LIMITED_PATHS = [
  '/api/auth/login',
  '/api/auth/forgot-password',
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/resend-verification',
  '/api/auth/google',
  '/api/auth/reset-password',
] as const;

export function createApp(): Application {
  const app = express();

  app.get('/live', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok', uptime: process.uptime(), ts: Date.now() });
  });

  app.get('/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const { db } = await import('@dripl/db');
      await db.$queryRaw`SELECT 1`;
      res.status(200).json({
        status: 'ok',
        uptime: process.uptime(),
        memoryMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
        ts: Date.now(),
      });
    } catch {
      res.status(503).json({ status: 'error', message: 'Database unreachable', ts: Date.now() });
    }
  });

  app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
  app.use(helmet());
  app.use(compression());
  app.use(rateLimitMiddleware);

  const allowedOrigins = getAllowedOrigins();

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.some(o => origin === o)) {
          callback(null, true);
        } else {
          callback(new Error(`CORS: origin ${origin} not allowed`));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'x-csrf-token'],
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(cookieParser());

  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ service: 'dripl-http', status: 'ok' });
  });

  app.get('/metrics', (req, res) => {
    const metricsToken = process.env.METRICS_TOKEN;
    if (!metricsToken) {
      if (process.env.NODE_ENV === 'production') {
        res.status(404).end();
        return;
      }
    } else {
      const auth = req.headers.authorization;
      if (auth !== `Bearer ${metricsToken}`) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    let imageStorage = 'misconfigured';
    try {
      imageStorage = resolveImageStoreConfig().kind;
    } catch {
      /* reported as misconfigured; /health keeps the process-level signal */
    }
    res.json({
      uptime: process.uptime(),
      memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      imageStorage,
    });
  });

  app.get('/csrf-token', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = generateCsrfToken(res);
    res.json({ token });
  });

  app.use('/api/auth/login', validateCsrfToken);
  app.use('/api/auth/forgot-password', validateCsrfToken);
  app.use('/api/auth/register', validateCsrfToken);
  app.use('/api/auth/reset-password', validateCsrfToken);
  app.use('/api/auth/change-password', validateCsrfToken);
  app.use('/api/auth/logout', validateCsrfToken);
  app.use('/api/auth/ws-ticket', validateCsrfToken);
  app.use('/api/auth/resend-verification', validateCsrfToken);
  app.use('/api/auth/verify-email', validateCsrfToken);
  app.use('/api/auth/profile', validateCsrfToken);

  for (const path of AUTH_RATE_LIMITED_PATHS) {
    app.use(path, authRateLimitMiddleware);
  }
  app.use('/api/auth', authRouter);
  app.use('/api/auth', wsTicketRouter);
  app.use('/api/share', validateCsrfToken, shareRouter);
  app.use('/api/files', validateCsrfToken, authMiddleware, filesRouter);
  app.use('/api/folders', validateCsrfToken, authMiddleware, foldersRouter);
  app.use('/api/rooms', validateCsrfToken, roomRoutes);
  app.use('/api/images', imageUploadRouter, validateCsrfToken, imagesRouter);

  app.use('/internal', createInternalRouter());

  Sentry.setupExpressErrorHandler(app, {
    shouldHandleError: error => !classifyOperationalError(error),
  });

  app.use((error: Error, req: Request, res: Response, _next: NextFunction) => {
    const operational = classifyOperationalError(error);
    if (operational) {
      logger.warn(
        {
          event: 'http_client_error',
          kind: operational.kind,
          method: req.method,
        },
        'Rejected a malformed client request'
      );
    } else {
      logger.error(
        { event: 'http_server_error', error: error.message, stack: error.stack },
        'Unhandled HTTP server error'
      );
    }
    sendError(res, 500, 'INTERNAL_ERROR', 'Internal server error');
  });

  return app;
}
