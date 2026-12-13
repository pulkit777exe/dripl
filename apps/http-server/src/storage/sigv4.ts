import { createHash, createHmac } from 'node:crypto';

export const SIGV4_ALGORITHM = 'AWS4-HMAC-SHA256';

export const SHA256_OF_EMPTY_PAYLOAD =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface SigV4Request {
  method: string;
  host: string;
  path: string;
  query?: Readonly<Record<string, string>>;
  headers?: Readonly<Record<string, string>>;
  payloadHash: string;
}

export interface SigV4Input extends SigV4Request {
  credentials: SigV4Credentials;
  region: string;
  service: string;
  date: Date;
}

export interface SigV4Result {
  amzDate: string;
  canonicalRequest: string;
  stringToSign: string;
  credentialScope: string;
  signedHeaders: string;
  signature: string;
  authorization: string;
  headers: Record<string, string>;
}

export function sha256Hex(payload: Uint8Array): string {
  return createHash('sha256').update(payload).digest('hex');
}

export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
  );
}

export function formatAmzDate(date: Date): string {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

function encodePath(path: string): string {
  const absolute = path.startsWith('/') ? path : `/${path}`;
  return absolute.split('/').map(uriEncode).join('/');
}

function encodeQuery(query: Readonly<Record<string, string>> | undefined): string {
  if (!query) return '';
  return Object.entries(query)
    .map(([name, value]) => [uriEncode(name), uriEncode(value)] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function canonicalizeHeaders(headers: Readonly<Record<string, string>>): {
  block: string;
  signed: string;
} {
  const entries = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase().trim(), value.trim()] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    block: entries.map(([name, value]) => `${name}:${value}\n`).join(''),
    signed: entries.map(([name]) => name).join(';'),
  };
}

function deriveSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string
): Buffer {
  const kDate = createHmac('sha256', `AWS4${secretAccessKey}`).update(dateStamp).digest();
  const kRegion = createHmac('sha256', kDate).update(region).digest();
  const kService = createHmac('sha256', kRegion).update(service).digest();
  return createHmac('sha256', kService).update('aws4_request').digest();
}

export function signRequest(input: SigV4Input): SigV4Result {
  const amzDate = formatAmzDate(input.date);
  const dateStamp = amzDate.slice(0, 8);

  const allHeaders: Record<string, string> = { host: input.host };
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    const lower = name.toLowerCase();
    allHeaders[lower] = lower === 'host' ? input.host : value;
  }
  allHeaders['x-amz-date'] = amzDate;

  const { block, signed } = canonicalizeHeaders(allHeaders);
  const credentialScope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;

  const canonicalRequest = [
    input.method.toUpperCase(),
    encodePath(input.path),
    encodeQuery(input.query),
    block,
    signed,
    input.payloadHash,
  ].join('\n');

  const stringToSign = [
    SIGV4_ALGORITHM,
    amzDate,
    credentialScope,
    sha256Hex(Buffer.from(canonicalRequest, 'utf8')),
  ].join('\n');

  const signingKey = deriveSigningKey(
    input.credentials.secretAccessKey,
    dateStamp,
    input.region,
    input.service
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  const authorization =
    `${SIGV4_ALGORITHM} Credential=${input.credentials.accessKeyId}/${credentialScope}` +
    `, SignedHeaders=${signed}, Signature=${signature}`;

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(allHeaders)) {
    if (name !== 'host') headers[name] = value;
  }
  headers.authorization = authorization;

  return {
    amzDate,
    canonicalRequest,
    stringToSign,
    credentialScope,
    signedHeaders: signed,
    signature,
    authorization,
    headers,
  };
}
