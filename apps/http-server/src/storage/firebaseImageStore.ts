import { createPrivateKey } from 'node:crypto';
import { JWT } from 'google-auth-library';
import { ImageStoreError, assertImageKey, type ImageStore } from './imageStore';
import { uriEncode } from './sigv4';

export interface FirebaseServiceAccount {
  clientEmail: string;
  privateKey: string;
}

export interface FirebaseAccessToken {
  token: string;
  expiresAt: number;
}

export type FirebaseTokenSigner = () => Promise<FirebaseAccessToken>;

export interface FirebaseFetchInit {
  method: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  signal?: AbortSignal;
}

export interface FirebaseFetchResponse {
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  readonly headers?: { get(name: string): string | null } | null;
}

export type FirebaseFetch = (
  url: string,
  init: FirebaseFetchInit
) => Promise<FirebaseFetchResponse>;

export interface FirebaseImageStoreOptions {
  bucket: string;
  endpoint: string;
  prefix: string;
  serviceAccount: FirebaseServiceAccount;
  fetch?: FirebaseFetch;
  signer?: FirebaseTokenSigner;
  now?: () => Date;
  requestTimeoutMs?: number;
}

export const DEFAULT_FIREBASE_ENDPOINT = 'https://firebasestorage.googleapis.com';
export const DEFAULT_FIREBASE_REQUEST_TIMEOUT_MS = 15_000;

export const FIREBASE_STORAGE_PREFIXES = {
  images: 'images',
} as const;

export const FIREBASE_STORAGE_SCOPE = 'https://www.googleapis.com/auth/devstorage.read_write';

const TOKEN_REFRESH_SKEW_MS = 5 * 60_000;

const GOOGLE_ACCESS_TOKEN_LIFETIME_MS = 3_600_000;

const MAX_ERROR_BODY_BYTES = 4_096;

export function createFirebaseImageStore(options: FirebaseImageStoreOptions): ImageStore {
  const apiRoot = new URL(options.endpoint);
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.requestTimeoutMs ?? DEFAULT_FIREBASE_REQUEST_TIMEOUT_MS;
  const sign = options.signer ?? createFirebaseSigner({ serviceAccount: options.serviceAccount });

  const objectName = (key: string): string => `${options.prefix}/${key}`;

  const uploadUrl = (name: string): string =>
    `${apiRoot.origin}/v0/b/${uriEncode(options.bucket)}/o` +
    `?uploadType=media&name=${uriEncode(name)}`;

  const downloadUrl = (name: string): string =>
    `${apiRoot.origin}/v0/b/${uriEncode(options.bucket)}/o/${uriEncode(name)}?alt=media`;

  let cachedToken: { header: string; validUntil: number } | null = null;

  const authorizationHeader = async (): Promise<string> => {
    const at = now().getTime();
    if (cachedToken !== null && cachedToken.validUntil - TOKEN_REFRESH_SKEW_MS > at) {
      return cachedToken.header;
    }
    const minted = await mintAccessToken(sign, at);
    cachedToken = { header: `Bearer ${minted.token}`, validUntil: minted.expiresAt };
    return cachedToken.header;
  };

  const send = async (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    body: Buffer | undefined,
    contentType: string | undefined
  ): Promise<FirebaseFetchResponse> => {
    let authorization: string;
    try {
      authorization = await authorizationHeader();
    } catch (error) {
      if (error instanceof ImageStoreError) throw error;
      throw new ImageStoreError({
        code: 'unreachable',
        storeKind: 'firebase',
        retryable: true,
        message:
          `Firebase Storage could not issue an access token for ${method}: ` +
          redactFirebaseSecrets(describeError(error), [options.serviceAccount.privateKey]),
      });
    }

    const headers: Record<string, string> = { authorization };
    if (contentType !== undefined) headers['content-type'] = contentType;

    const init: FirebaseFetchInit = { method, headers };
    if (body) init.body = body;
    init.signal = AbortSignal.timeout(timeoutMs);

    try {
      return await (options.fetch ?? defaultFetch)(url, init);
    } catch (error) {
      throw new ImageStoreError({
        code: 'unreachable',
        storeKind: 'firebase',
        retryable: true,
        message:
          `Firebase Storage at ${apiRoot.host} did not answer ${method}: ` +
          redactFirebaseSecrets(describeError(error), [
            options.serviceAccount.privateKey,
            authorization,
          ]),
      });
    }
  };

  return {
    kind: 'firebase',

    async put(key: string, body: Buffer, contentType: string): Promise<void> {
      assertImageKey(key);
      const name = objectName(key);
      const response = await send('POST', uploadUrl(name), body, contentType);
      if (response.status < 200 || response.status >= 300) {
        throw await failure('put', key, response, options.serviceAccount);
      }
      await response.arrayBuffer().catch(() => undefined);
    },

    async get(key: string): Promise<Buffer | null> {
      assertImageKey(key);
      const name = objectName(key);
      const response = await send('GET', downloadUrl(name), undefined, undefined);
      if (response.status === 404) return null;
      if (response.status < 200 || response.status >= 300) {
        throw await failure('get', key, response, options.serviceAccount);
      }
      return Buffer.from(await response.arrayBuffer());
    },

    async delete(key: string): Promise<void> {
      assertImageKey(key);
      const name = objectName(key);
      const response = await send('DELETE', downloadUrl(name), undefined, undefined);
      if (response.status === 404) return;
      if (response.status < 200 || response.status >= 300) {
        throw await failure('delete', key, response, options.serviceAccount);
      }
      await response.arrayBuffer().catch(() => undefined);
    },
  };
}

async function mintAccessToken(
  sign: FirebaseTokenSigner,
  nowMs: number
): Promise<FirebaseAccessToken> {
  const minted = await sign();
  if (typeof minted.token !== 'string' || minted.token.length === 0) {
    throw new ImageStoreError({
      code: 'not_configured',
      storeKind: 'firebase',
      message: 'Object storage is misconfigured: the Firebase token signer returned no token',
    });
  }
  const usableExpiry =
    Number.isFinite(minted.expiresAt) && minted.expiresAt > nowMs ? minted.expiresAt : null;
  return {
    token: minted.token,
    expiresAt: usableExpiry ?? nowMs + GOOGLE_ACCESS_TOKEN_LIFETIME_MS,
  };
}

function parseGoogleError(body: string): { status?: string; reason?: string; message?: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null) return {};
  const outer = (parsed as Record<string, unknown>).error;
  if (typeof outer !== 'object' || outer === null) return {};
  const record = outer as Record<string, unknown>;

  const status = typeof record.status === 'string' ? record.status : undefined;
  const message = typeof record.message === 'string' ? record.message : undefined;

  const details = record.errors;
  const first = Array.isArray(details) ? details[0] : undefined;
  const reason =
    typeof first === 'object' &&
    first !== null &&
    typeof (first as Record<string, unknown>).reason === 'string'
      ? ((first as Record<string, unknown>).reason as string)
      : undefined;

  return { status, reason, message };
}

async function readErrorBody(response: FirebaseFetchResponse): Promise<string> {
  const declared = response.headers?.get('content-length') ?? null;
  if (declared !== null && Number(declared) > MAX_ERROR_BODY_BYTES) return '';
  try {
    const raw = Buffer.from(await response.arrayBuffer());
    return raw.subarray(0, MAX_ERROR_BODY_BYTES).toString('utf8');
  } catch {
    return '';
  }
}

async function failure(
  operation: 'put' | 'get' | 'delete',
  key: string,
  response: FirebaseFetchResponse,
  serviceAccount: FirebaseServiceAccount
): Promise<ImageStoreError> {
  const status = response.status;
  const body = await readErrorBody(response);
  const google = parseGoogleError(body);

  const forbidden = status === 401 || status === 403;
  const retryable = status === 408 || status === 429 || status >= 500;

  const detail = [google.status, google.reason, google.message].filter(
    (part): part is string => typeof part === 'string' && part.length > 0
  );

  let explanation: string;
  if (status === 401) {
    explanation =
      ' (the access token was rejected: wrong service account, revoked key, or clock skew)';
  } else if (status === 403) {
    explanation = ' (the service account lacks permission on this bucket or object)';
  } else if (status === 400) {
    explanation = ' (the request was rejected as invalid; check the bucket name and prefix)';
  } else if (status === 404) {
    explanation =
      operation === 'put'
        ? ' (Firebase does not distinguish a missing bucket from a rejected upload path, so this is reported as an unexpected response rather than as configuration)'
        : '';
  } else if (retryable) {
    explanation = ' (Firebase reported a transient failure; the same request may succeed)';
  } else {
    explanation = '';
  }

  const reported = detail.length > 0 ? ` — ${detail.join(' / ')}` : '';

  return new ImageStoreError({
    code: forbidden ? 'forbidden' : 'unexpected_response',
    storeKind: 'firebase',
    retryable,
    status,
    message: redactFirebaseSecrets(
      `Firebase Storage rejected ${operation} ${key} with status ${status}${explanation}${reported}`,
      [serviceAccount.privateKey, body]
    ),
  });
}

export function redactFirebaseSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) out = out.split(secret).join('[redacted]');
  }
  return out;
}

export interface FirebaseSignerOptions {
  serviceAccount: FirebaseServiceAccount;
  subject?: string;
  scope?: string;
  now?: () => number;
}

export function createFirebaseSigner(options: FirebaseSignerOptions): FirebaseTokenSigner {
  const privateKey = normalizeFirebasePrivateKey(options.serviceAccount.privateKey);
  try {
    createPrivateKey(privateKey);
  } catch (error) {
    throw new ImageStoreError({
      code: 'not_configured',
      storeKind: 'firebase',
      message:
        'Object storage is misconfigured: IMAGE_FIREBASE_PRIVATE_KEY is not a PEM-encoded ' +
        `RSA private key (${describeError(error)})`,
    });
  }

  const client = new JWT({
    email: options.serviceAccount.clientEmail,
    key: privateKey,
    scopes: options.scope ?? FIREBASE_STORAGE_SCOPE,
    ...(options.subject ? { subject: options.subject } : {}),
  });
  const clock = options.now ?? (() => Date.now());

  return async (): Promise<FirebaseAccessToken> => {
    let token: string | null | undefined;
    try {
      ({ token } = await client.getAccessToken());
    } catch (error) {
      throw tokenFailure(error, options.serviceAccount);
    }
    if (typeof token !== 'string' || token.length === 0) {
      throw new ImageStoreError({
        code: 'not_configured',
        storeKind: 'firebase',
        message:
          'Object storage is misconfigured: the Firebase token endpoint returned no access token',
      });
    }
    const expiry = client.credentials?.expiry_date;
    return {
      token,
      expiresAt: typeof expiry === 'number' ? expiry : clock() + GOOGLE_ACCESS_TOKEN_LIFETIME_MS,
    };
  };
}

function tokenFailure(error: unknown, serviceAccount: FirebaseServiceAccount): ImageStoreError {
  const response = readRecord(readRecord(error)?.response);
  const status = readNumber(response, 'status') ?? readNumber(readRecord(error), 'code');
  const forbidden = status === 401 || status === 403;

  return new ImageStoreError({
    code: forbidden ? 'forbidden' : 'unreachable',
    storeKind: 'firebase',
    retryable: !forbidden,
    status: status ?? null,
    message: redactFirebaseSecrets(
      `Firebase Storage could not mint an access token for ${serviceAccount.clientEmail}: ` +
        describeError(error),
      [serviceAccount.privateKey]
    ),
  });
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function readNumber(source: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = source?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
}

export function normalizeFirebasePrivateKey(value: string): string {
  const normalized = value.includes('\\n') ? value.split('\\n').join('\n') : value;
  return normalized.trim();
}

type FetchHost = {
  fetch?: (url: string, init: FirebaseFetchInit) => Promise<FirebaseFetchResponse>;
};

const defaultFetch: FirebaseFetch = (url, init) => {
  const candidate = (globalThis as FetchHost).fetch;
  if (!candidate) {
    return Promise.reject(new Error('global fetch is unavailable in this runtime'));
  }
  return candidate.call(globalThis, url, init);
};
