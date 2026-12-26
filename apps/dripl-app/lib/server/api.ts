import { headers as requestHeaders } from 'next/headers';
import { apiBaseUrl } from './api-base-url';
import { bffClientHeaders } from './bff-client';
import { fetchWithColdStartRetry } from '../cold-start';
import type { SessionBearer } from './session';

export type ServerFetchCache = 'no-store';

export class ServerApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ServerApiError';
    this.status = status;
  }
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const parsed = (await response.json()) as { message?: string; error?: string };
    return parsed.message ?? parsed.error ?? 'Request failed';
  } catch {
    return 'Request failed';
  }
}

function unwrapEnvelope<T>(body: unknown): T {
  if (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.prototype.hasOwnProperty.call(body, 'data')
  ) {
    return (body as { data: T }).data;
  }
  return body as T;
}

export type ServerFetchOptions = {
  token: SessionBearer;
  cache: ServerFetchCache;
  signal?: AbortSignal;
};

async function upstreamHeaders(token: SessionBearer): Promise<Headers> {
  const client = process.env.BFF_CLIENT_SECRET ? bffClientHeaders(await requestHeaders()) : {};
  const headers = new Headers({ Accept: 'application/json', ...client });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

export async function serverApiGet<T>(path: string, options: ServerFetchOptions): Promise<T> {
  const response = await fetchWithColdStartRetry(`${apiBaseUrl()}${path}`, {
    headers: await upstreamHeaders(options.token),
    cache: options.cache,
    redirect: 'error',
    signal: options.signal,
  });

  if (!response.ok) {
    throw new ServerApiError(response.status, await errorMessage(response));
  }

  return unwrapEnvelope<T>(await response.json());
}

export type ServerApiCallOptions = ServerFetchOptions & {
  method?: 'GET' | 'POST';
  body?: unknown;
};

export async function serverApiCall<T>(path: string, options: ServerApiCallOptions): Promise<T> {
  const headers = await upstreamHeaders(options.token);

  const init: RequestInit = {
    method: options.method ?? 'GET',
    headers,
    cache: options.cache,
    redirect: 'error',
    signal: options.signal,
  };
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = JSON.stringify(options.body);
  }

  const response = await fetchWithColdStartRetry(`${apiBaseUrl()}${path}`, init);

  if (!response.ok) {
    throw new ServerApiError(response.status, await errorMessage(response));
  }

  return unwrapEnvelope<T>(await response.json());
}

export function serverApiError(error: unknown, statuses: readonly number[]): boolean {
  return error instanceof ServerApiError && statuses.includes(error.status);
}
