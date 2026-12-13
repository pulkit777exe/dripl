import type { Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import type { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { logger } from '../logger';
import { sendError } from './response';
import { sendServiceError } from './serviceResult';

export type RouteAuth = 'required' | 'optional' | 'none';

export interface RouteValidationOverride {
  code?: string;
  message?: string;
}

export type RouteInternalError = string | { code?: string; message?: string };

export interface RouteHandlerContext<Body, Query, Params> {
  userId: string | undefined;
  body: Body;
  query: Query;
  params: Params;
  req: AuthenticatedRequest;
  res: Response;
}

export type ErrorKindOf<Result> = Exclude<Extract<Result, { kind: string }>['kind'], 'ok'>;

export type ErrorMessages<Result> = [ErrorKindOf<Result>] extends [never]
  ? Record<string, string> | undefined
  : { [Kind in ErrorKindOf<Result>]: string };

export interface DefineRouteOptions<Body, Query, Params, Result> {
  body?: ZodType<Body>;
  query?: ZodType<Query>;
  params?: ZodType<Params>;
  invalidBody?: RouteValidationOverride;
  invalidQuery?: RouteValidationOverride;
  invalidParams?: RouteValidationOverride;
  errors?: ErrorMessages<Result>;
  event: string;
  internalError?: RouteInternalError;
}

export type AuthUserId<Auth extends RouteAuth> = Auth extends 'required'
  ? string
  : string | undefined;

export function defineRoute<
  Body = unknown,
  Query = unknown,
  Params = unknown,
  Result = unknown,
  const Auth extends RouteAuth = 'optional',
>(options: DefineRouteOptions<Body, Query, Params, Result> & {
  auth?: Auth;
  handler: (
    ctx: Omit<RouteHandlerContext<Body, Query, Params>, 'userId'> & { userId: AuthUserId<Auth> }
  ) => Promise<Result> | Result;
}): RequestHandler {
  const {
    auth = 'optional',
    body: bodySchema,
    query: querySchema,
    params: paramsSchema,
    invalidBody,
    invalidQuery,
    invalidParams,
    errors,
    event,
    internalError,
    handler,
  } = options;

  const routeHandler = async (req: Request, res: Response): Promise<void> => {
    const authed = req as AuthenticatedRequest;

    if (auth === 'required' && !authed.userId) {
      sendError(res, 401, 'UNAUTHORIZED', 'Authentication required');
      return;
    }

    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        return originalJson({ data: body });
      }
      return originalJson(body);
    }) as typeof res.json;

    let body = req.body as Body;
    if (bodySchema) {
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: invalidBody?.code ?? 'INVALID_PAYLOAD',
          message: invalidBody?.message ?? 'Invalid request payload',
          statusCode: 400,
          details: parsed.error.flatten(),
        });
        return;
      }
      body = parsed.data;
    }

    let query = req.query as Query;
    if (querySchema) {
      const parsed = querySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: invalidQuery?.code ?? 'INVALID_QUERY',
          message: invalidQuery?.message ?? 'Invalid query parameters',
          statusCode: 400,
          details: parsed.error.flatten(),
        });
        return;
      }
      query = parsed.data;
    }

    let params = req.params as Params;
    if (paramsSchema) {
      const parsed = paramsSchema.safeParse(req.params);
      if (!parsed.success) {
        res.status(400).json({
          error: invalidParams?.code ?? 'INVALID_PAYLOAD',
          message: invalidParams?.message ?? 'Invalid request parameters',
          statusCode: 400,
          details: parsed.error.flatten(),
        });
        return;
      }
      params = parsed.data;
    }

    try {
      const result = await handler({
        userId: authed.userId as AuthUserId<Auth>,
        body,
        query,
        params,
        req: authed,
        res,
      });
      if (isServiceError(result)) {
        const failure: { kind: string } = result;
        sendServiceError(res, failure, (errors ?? {}) as unknown as Record<string, string>);
      }
    } catch (error) {
      logger.error({ event, error });
      const { code, message } = internalErrorParts(internalError);
      sendError(res, 500, code, message);
    }
  };

  return routeHandler;
}

function isServiceError(value: unknown): value is { kind: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    (value as { kind: unknown }).kind !== 'ok'
  );
}

function internalErrorParts(internalError: RouteInternalError | undefined): {
  code: string;
  message: string;
} {
  if (typeof internalError === 'string') return { code: 'INTERNAL_ERROR', message: internalError };
  return {
    code: internalError?.code ?? 'INTERNAL_ERROR',
    message: internalError?.message ?? 'Internal server error',
  };
}
