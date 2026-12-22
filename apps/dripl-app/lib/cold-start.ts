// A Render Free instance takes about a minute to wake. Safe requests retry
// through that window instead of failing the first page load after a sleep.
// Writes are never retried here: only the ones that are naturally idempotent
// (the autosave's expectedUpdatedAt compare-and-swap) handle that themselves.

export const COLD_START_RETRY_DELAYS_MS = [
  1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000, 15_000,
];

const RETRYABLE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const BFF_COLD_START_MESSAGE = 'API service unavailable';

export function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function isColdStartResponse(response: Response): Promise<boolean> {
  if (response.status === 502 || response.status === 504) return true;
  if (response.status !== 503) return false;
  try {
    const text = await response.clone().text();
    return text.includes(BFF_COLD_START_MESSAGE);
  } catch {
    return false;
  }
}

export async function fetchWithColdStartRetry(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  if (!RETRYABLE_METHODS.has(method)) return fetch(url, init);

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, init);
    if (attempt >= COLD_START_RETRY_DELAYS_MS.length || !(await isColdStartResponse(response))) {
      return response;
    }
    await delay(COLD_START_RETRY_DELAYS_MS[attempt]!, init.signal);
  }
}
