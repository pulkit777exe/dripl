export type ImageStoreKind = 'filesystem' | 's3' | 'firebase';

const IMAGE_KEY_PATTERN = /^[a-f0-9-]+\.(png|jpg|gif|webp)$/i;

const INVALID_IMAGE_ID_MESSAGE = 'Invalid image id';

export class InvalidImageKeyError extends Error {
  constructor() {
    super(INVALID_IMAGE_ID_MESSAGE);
    this.name = 'InvalidImageKeyError';
  }
}

export function isImageKey(key: string): boolean {
  return IMAGE_KEY_PATTERN.test(key);
}

export function assertImageKey(key: string): string {
  if (!isImageKey(key)) {
    throw new InvalidImageKeyError();
  }
  return key;
}

export type ImageStoreErrorCode =
  'not_configured' | 'unreachable' | 'forbidden' | 'unexpected_response' | 'local_io';

export interface ImageStoreErrorInit {
  code: ImageStoreErrorCode;
  message: string;
  storeKind: ImageStoreKind;
  retryable?: boolean;
  status?: number | null;
}

export class ImageStoreError extends Error {
  readonly code: ImageStoreErrorCode;
  readonly storeKind: ImageStoreKind;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(init: ImageStoreErrorInit) {
    super(init.message);
    this.name = 'ImageStoreError';
    this.code = init.code;
    this.storeKind = init.storeKind;
    this.retryable = init.retryable ?? false;
    this.status = init.status ?? null;
  }
}

export interface ImageStore {
  readonly kind: ImageStoreKind;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}
