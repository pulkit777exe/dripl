import { join } from 'node:path';
import { createFilesystemImageStore } from './filesystemImageStore';
import {
  createFirebaseImageStore,
  DEFAULT_FIREBASE_ENDPOINT,
  DEFAULT_FIREBASE_REQUEST_TIMEOUT_MS,
  FIREBASE_STORAGE_PREFIXES,
  normalizeFirebasePrivateKey,
  type FirebaseFetch,
  type FirebaseImageStoreOptions,
  type FirebaseServiceAccount,
  type FirebaseTokenSigner,
} from './firebaseImageStore';
import { ImageStoreError, type ImageStore, type ImageStoreKind } from './imageStore';
import {
  createS3ImageStore,
  DEFAULT_S3_REQUEST_TIMEOUT_MS,
  type S3CredentialProvider,
  type S3Credentials,
  type S3Fetch,
} from './s3ImageStore';
import { logger } from '../logger';

export interface FilesystemImageStoreConfig {
  kind: 'filesystem';
  directory: string;
}

export interface S3ImageStoreConfig {
  kind: 's3';
  bucket: string;
  region: string;
  endpoint: string;
  forcePathStyle: boolean;
  credentials: S3Credentials;
  requestTimeoutMs: number;
}

export interface FirebaseImageStoreConfig {
  kind: 'firebase';
  bucket: string;
  endpoint: string;
  prefix: string;
  serviceAccount: FirebaseServiceAccount;
  requestTimeoutMs: number;
}

export type ImageStoreConfig =
  FilesystemImageStoreConfig | S3ImageStoreConfig | FirebaseImageStoreConfig;

export const DEFAULT_IMAGE_STORAGE_DIR = join(process.cwd(), 'uploads', 'images');
export const DEFAULT_S3_REGION = 'us-east-1';

export const ALLOW_FILESYSTEM_IMAGE_STORAGE = 'ALLOW_FILESYSTEM_IMAGE_STORAGE';

/**
 * Refuses to boot a production server that would write images to an ephemeral
 * filesystem. Render (and any container without a persistent volume) loses
 * local files on restart, redeploy or spin-down, so the default in production
 * must be external object storage. The opt-in exists for self-hosted
 * deployments whose image directory really is on a persistent volume.
 */
export function assertDurableImageStorage(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  if (resolveImageStoreConfig(env).kind !== 'filesystem') return;
  const optedIn = ['1', 'true', 'yes', 'on'].includes(
    trim(env[ALLOW_FILESYSTEM_IMAGE_STORAGE]).toLowerCase()
  );
  if (optedIn) return;
  throw new ImageStoreError({
    code: 'not_configured',
    storeKind: 'filesystem',
    message:
      'Image storage is the local filesystem in production, which is ephemeral on Render: uploaded images are lost on restart, redeploy or spin-down. Set IMAGE_S3_BUCKET (or IMAGE_FIREBASE_BUCKET), or set ALLOW_FILESYSTEM_IMAGE_STORAGE=true only when the directory is on a persistent volume.',
  });
}

export function resolveImageStoreConfig(env: NodeJS.ProcessEnv = process.env): ImageStoreConfig {
  const s3Bucket = trim(env.IMAGE_S3_BUCKET);
  const firebaseBucket = trim(env.IMAGE_FIREBASE_BUCKET);

  if (s3Bucket && firebaseBucket) {
    throw notConfigured(
      's3',
      'IMAGE_S3_BUCKET / IMAGE_FIREBASE_BUCKET',
      'are both set; clear one so exactly one object store is active'
    );
  }
  if (firebaseBucket) return resolveFirebaseConfig(env, firebaseBucket);
  if (s3Bucket) return resolveS3Config(env, s3Bucket);

  return {
    kind: 'filesystem',
    directory: trim(env.IMAGE_STORAGE_DIR) || DEFAULT_IMAGE_STORAGE_DIR,
  };
}

function resolveS3Config(env: NodeJS.ProcessEnv, bucket: string): S3ImageStoreConfig {
  assertBucketName(bucket, 'IMAGE_S3_BUCKET');
  return {
    kind: 's3',
    bucket,
    region: trim(env.IMAGE_S3_REGION) || DEFAULT_S3_REGION,
    endpoint: resolveEndpoint(
      trim(env.IMAGE_S3_ENDPOINT),
      'IMAGE_S3_ENDPOINT',
      `s3.${trim(env.IMAGE_S3_REGION) || DEFAULT_S3_REGION}.amazonaws.com`
    ),
    forcePathStyle: parseBoolean(env.IMAGE_S3_PATH_STYLE, 'IMAGE_S3_PATH_STYLE', true),
    credentials: resolveS3Credentials(env),
    requestTimeoutMs: resolveTimeoutMs(env, 'IMAGE_S3_TIMEOUT_MS', DEFAULT_S3_REQUEST_TIMEOUT_MS),
  };
}

function resolveFirebaseConfig(env: NodeJS.ProcessEnv, bucket: string): FirebaseImageStoreConfig {
  assertBucketName(bucket, 'IMAGE_FIREBASE_BUCKET');

  const clientEmail = trim(env.IMAGE_FIREBASE_CLIENT_EMAIL);
  if (!clientEmail) {
    throw notConfigured(
      'firebase',
      'IMAGE_FIREBASE_CLIENT_EMAIL',
      'is required when IMAGE_FIREBASE_BUCKET is set'
    );
  }
  const privateKey = normalizeFirebasePrivateKey(env.IMAGE_FIREBASE_PRIVATE_KEY ?? '');
  if (!privateKey) {
    throw notConfigured(
      'firebase',
      'IMAGE_FIREBASE_PRIVATE_KEY',
      'is required when IMAGE_FIREBASE_BUCKET is set'
    );
  }

  return {
    kind: 'firebase',
    bucket,
    endpoint: resolveBareOrigin(
      trim(env.IMAGE_FIREBASE_ENDPOINT) || DEFAULT_FIREBASE_ENDPOINT,
      'IMAGE_FIREBASE_ENDPOINT'
    ),
    prefix: resolveFirebasePrefix(env.IMAGE_FIREBASE_PREFIX),
    serviceAccount: { clientEmail, privateKey },
    requestTimeoutMs: resolveTimeoutMs(
      env,
      'IMAGE_FIREBASE_TIMEOUT_MS',
      DEFAULT_FIREBASE_REQUEST_TIMEOUT_MS
    ),
  };
}

function trim(value: string | undefined): string {
  return (value ?? '').trim();
}

function parseBoolean(value: string | undefined, variable: string, fallback: boolean): boolean {
  const normalized = trim(value).toLowerCase();
  if (normalized === '') return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  throw notConfigured('s3', variable, 'must be one of true/false/1/0/yes/no/on/off');
}

function assertBucketName(bucket: string, variable: string): void {
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw notConfigured(
      currentKindFor(variable),
      variable,
      'must be 3-63 characters of lowercase letters, digits, dots and hyphens'
    );
  }
}

function currentKindFor(variable: string): ImageStoreKind {
  return variable.startsWith('IMAGE_FIREBASE_') ? 'firebase' : 's3';
}

function resolveEndpoint(raw: string, variable: string, fallbackOrigin: string): string {
  return resolveBareOrigin(raw || fallbackOrigin, variable);
}

function resolveBareOrigin(raw: string, variable: string): string {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw notConfigured(currentKindFor(variable), variable, 'is not a valid host or URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw notConfigured(currentKindFor(variable), variable, 'must use http or https');
  }
  if (url.username || url.password) {
    throw notConfigured(currentKindFor(variable), variable, 'must not contain credentials');
  }
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw notConfigured(
      currentKindFor(variable),
      variable,
      'must be a bare origin with no path or query'
    );
  }
  return url.origin;
}

function resolveFirebasePrefix(raw: string | undefined): string {
  const prefix = trim(raw);
  if (!prefix) return FIREBASE_STORAGE_PREFIXES.images;
  if (prefix.length > 255) {
    throw notConfigured('firebase', 'IMAGE_FIREBASE_PREFIX', 'must be at most 255 characters');
  }
  const wellFormed = /^[A-Za-z0-9](?:[A-Za-z0-9._/-]*[A-Za-z0-9])?$/.test(prefix);
  if (!wellFormed || prefix.includes('..') || prefix.includes('//')) {
    throw notConfigured(
      'firebase',
      'IMAGE_FIREBASE_PREFIX',
      'must be a relative object path such as "images" or "tenants/acme", with no ".." segment, no empty segment, and no leading or trailing slash'
    );
  }
  return prefix;
}

function resolveS3Credentials(env: NodeJS.ProcessEnv): S3Credentials {
  const accessKeyId = trim(env.IMAGE_S3_ACCESS_KEY_ID);
  const secretAccessKey = trim(env.IMAGE_S3_SECRET_ACCESS_KEY);
  const sessionToken = trim(env.IMAGE_S3_SESSION_TOKEN);

  if (!accessKeyId)
    throw notConfigured('s3', 'IMAGE_S3_ACCESS_KEY_ID', 'is required when IMAGE_S3_BUCKET is set');
  if (!secretAccessKey) {
    throw notConfigured(
      's3',
      'IMAGE_S3_SECRET_ACCESS_KEY',
      'is required when IMAGE_S3_BUCKET is set'
    );
  }
  return sessionToken
    ? { accessKeyId, secretAccessKey, sessionToken }
    : { accessKeyId, secretAccessKey };
}

function resolveTimeoutMs(env: NodeJS.ProcessEnv, variable: string, fallback: number): number {
  const raw = trim(env[variable]);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw notConfigured(
      currentKindFor(variable),
      variable,
      'must be a positive number of milliseconds'
    );
  }
  return parsed;
}

function notConfigured(kind: ImageStoreKind, variable: string, problem: string): ImageStoreError {
  return new ImageStoreError({
    code: 'not_configured',
    storeKind: kind,
    message: `Object storage is misconfigured: ${variable} ${problem}`,
  });
}

export type ImageStoreDescription =
  | { kind: 'filesystem'; directory: string }
  | {
      kind: 's3';
      bucket: string;
      region: string;
      endpoint: string;
      forcePathStyle: boolean;
    }
  | {
      kind: 'firebase';
      bucket: string;
      endpoint: string;
      prefix: string;
      clientEmail: string;
    };

export function describeImageStoreConfig(config: ImageStoreConfig): ImageStoreDescription {
  switch (config.kind) {
    case 'filesystem':
      return { kind: 'filesystem', directory: config.directory };
    case 's3':
      return {
        kind: 's3',
        bucket: config.bucket,
        region: config.region,
        endpoint: config.endpoint,
        forcePathStyle: config.forcePathStyle,
      };
    case 'firebase':
      return {
        kind: 'firebase',
        bucket: config.bucket,
        endpoint: config.endpoint,
        prefix: config.prefix,
        clientEmail: config.serviceAccount.clientEmail,
      };
  }
}

export interface ImageStoreDependencies {
  fetch?: S3Fetch;
  firebaseFetch?: FirebaseFetch;
  firebaseSigner?: FirebaseTokenSigner;
  now?: () => Date;
}

export function createImageStore(
  config: ImageStoreConfig,
  dependencies: ImageStoreDependencies = {}
): ImageStore {
  if (config.kind === 'filesystem') {
    return createFilesystemImageStore(config.directory);
  }

  if (config.kind === 'firebase') {
    assertBucketName(config.bucket, 'IMAGE_FIREBASE_BUCKET');
    const options: FirebaseImageStoreOptions = {
      bucket: config.bucket,
      endpoint: config.endpoint,
      prefix: config.prefix,
      serviceAccount: config.serviceAccount,
      requestTimeoutMs: config.requestTimeoutMs,
      ...(dependencies.firebaseFetch ? { fetch: dependencies.firebaseFetch } : {}),
      ...(dependencies.firebaseSigner ? { signer: dependencies.firebaseSigner } : {}),
      ...(dependencies.now ? { now: dependencies.now } : {}),
    };
    return createFirebaseImageStore(options);
  }

  assertBucketName(config.bucket, 'IMAGE_S3_BUCKET');
  const credentials: S3CredentialProvider = () => config.credentials;
  return createS3ImageStore({
    bucket: config.bucket,
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials,
    requestTimeoutMs: config.requestTimeoutMs,
    ...dependencies,
  });
}

let lastLoggedDescription: string | null = null;

export function getImageStore(): ImageStore {
  const config = resolveImageStoreConfig();
  const description = describeImageStoreConfig(config);
  const signature = JSON.stringify(description);
  if (signature !== lastLoggedDescription) {
    lastLoggedDescription = signature;
    logger.info({ event: 'image_store_configured', ...description });
  }
  try {
    return createImageStore(config);
  } catch (error) {
    logger.warn(
      { event: 'image_store_unavailable', ...description, reason: describeError(error) },
      'Image storage is not usable; image routes will fail until it is fixed'
    );
    throw error;
  }
}

export function resetImageStoreLogStateForTests(): void {
  lastLoggedDescription = null;
}

export { createFilesystemImageStore } from './filesystemImageStore';
export {
  assertImageKey,
  ImageStoreError,
  InvalidImageKeyError,
  isImageKey,
  type ImageStore,
  type ImageStoreErrorCode,
} from './imageStore';
export { createS3ImageStore, redact, DEFAULT_S3_REQUEST_TIMEOUT_MS } from './s3ImageStore';
export {
  createFirebaseImageStore,
  createFirebaseSigner,
  normalizeFirebasePrivateKey,
  redactFirebaseSecrets,
  DEFAULT_FIREBASE_ENDPOINT,
  DEFAULT_FIREBASE_REQUEST_TIMEOUT_MS,
  FIREBASE_STORAGE_PREFIXES,
  FIREBASE_STORAGE_SCOPE,
  type FirebaseAccessToken,
  type FirebaseFetch,
  type FirebaseFetchInit,
  type FirebaseFetchResponse,
  type FirebaseImageStoreOptions,
  type FirebaseServiceAccount,
  type FirebaseSignerOptions,
  type FirebaseTokenSigner,
} from './firebaseImageStore';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}
