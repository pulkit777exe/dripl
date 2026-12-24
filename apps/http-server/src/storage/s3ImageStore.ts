import { ImageStoreError, assertImageKey, type ImageStore } from './imageStore';
import {
  SHA256_OF_EMPTY_PAYLOAD,
  sha256Hex,
  signRequest,
  uriEncode,
  type SigV4Credentials,
} from './sigv4';

export interface S3Credentials extends SigV4Credentials {
  sessionToken?: string;
}

export type S3CredentialProvider = () => S3Credentials | Promise<S3Credentials>;

export interface S3FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  signal?: AbortSignal;
}

export interface S3FetchResponse {
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type S3Fetch = (url: string, init: S3FetchInit) => Promise<S3FetchResponse>;

export interface S3ImageStoreOptions {
  bucket: string;
  region: string;
  endpoint: string;
  forcePathStyle: boolean;
  credentials: S3CredentialProvider;
  fetch?: S3Fetch;
  now?: () => Date;
  requestTimeoutMs?: number;
}

export const DEFAULT_S3_REQUEST_TIMEOUT_MS = 15_000;

const S3_SERVICE = 's3';

export function createS3ImageStore(options: S3ImageStoreOptions): ImageStore {
  const endpoint = new URL(options.endpoint);
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_S3_REQUEST_TIMEOUT_MS;

  const objectUrl = (key: string): string => {
    const encodedKey = key
      .split('/')
      .map(segment => uriEncode(segment))
      .join('/');
    if (options.forcePathStyle) {
      return `${endpoint.protocol}//${endpoint.host}/${options.bucket}/${encodedKey}`;
    }
    return `${endpoint.protocol}//${options.bucket}.${endpoint.host}/${encodedKey}`;
  };

  const send = async (
    key: string,
    method: 'GET' | 'PUT' | 'DELETE',
    body: Buffer | undefined,
    contentType: string | undefined
  ): Promise<S3FetchResponse> => {
    const credentials = await options.credentials();
    const payloadHash = body ? sha256Hex(body) : SHA256_OF_EMPTY_PAYLOAD;
    const extraHeaders: Record<string, string> = { 'x-amz-content-sha256': payloadHash };
    if (contentType !== undefined) extraHeaders['content-type'] = contentType;
    if (credentials.sessionToken) {
      extraHeaders['x-amz-security-token'] = credentials.sessionToken;
    }

    const url = objectUrl(key);
    const target = new URL(url);
    const signed = signRequest({
      method,
      host: target.host,
      path: target.pathname,
      headers: extraHeaders,
      payloadHash,
      credentials,
      region: options.region,
      service: S3_SERVICE,
      date: now(),
    });

    const init: S3FetchInit = { method, headers: signed.headers };
    if (body) init.body = body;
    init.signal = AbortSignal.timeout(timeoutMs);

    let response: S3FetchResponse;
    try {
      response = await (options.fetch ?? defaultFetch)(url, init);
    } catch (error) {
      throw new ImageStoreError({
        code: 'unreachable',
        storeKind: 's3',
        retryable: true,
        message:
          `Image object store at ${endpoint.host} did not answer ` +
          `${method} ${key}: ${redact(describe(error), credentials)}`,
      });
    }
    return response;
  };

  return {
    kind: 's3',

    async put(key: string, body: Buffer, contentType: string): Promise<void> {
      assertImageKey(key);
      const response = await send(key, 'PUT', body, contentType);
      if (response.status < 200 || response.status >= 300) {
        throw failure(key, 'PUT', response.status);
      }
      await response.arrayBuffer().catch(() => undefined);
    },

    async get(key: string): Promise<Buffer | null> {
      assertImageKey(key);
      const response = await send(key, 'GET', undefined, undefined);
      if (response.status === 404) return null;
      if (response.status < 200 || response.status >= 300) {
        throw failure(key, 'GET', response.status);
      }
      return Buffer.from(await response.arrayBuffer());
    },

    async delete(key: string): Promise<void> {
      assertImageKey(key);
      const response = await send(key, 'DELETE', undefined, undefined);
      if (response.status === 404) return;
      if (response.status < 200 || response.status >= 300) {
        throw failure(key, 'DELETE', response.status);
      }
      await response.arrayBuffer().catch(() => undefined);
    },
  };
}

function failure(key: string, method: string, status: number): ImageStoreError {
  const forbidden = status === 401 || status === 403;
  return new ImageStoreError({
    code: forbidden ? 'forbidden' : 'unexpected_response',
    storeKind: 's3',
    retryable: status >= 500 || status === 429,
    status,
    message:
      `Image object store rejected ${method} ${key} with status ${status}` +
      (forbidden ? ' (credentials or bucket policy refused the request)' : ''),
  });
}

export function redact(message: string, credentials: S3Credentials): string {
  const secrets = [credentials.secretAccessKey, credentials.accessKeyId, credentials.sessionToken];
  let out = message;
  for (const secret of secrets) {
    if (secret !== undefined && secret.length > 0) out = out.split(secret).join('[redacted]');
  }
  return out;
}

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}

type FetchHost = { fetch?: (url: string, init: S3FetchInit) => Promise<S3FetchResponse> };

const defaultFetch: S3Fetch = (url, init) => {
  const candidate = (globalThis as FetchHost).fetch;
  if (!candidate) {
    return Promise.reject(new Error('global fetch is unavailable in this runtime'));
  }
  return candidate.call(globalThis, url, init);
};
