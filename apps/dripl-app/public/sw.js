/** Offline support for public editor shells and content-hashed build assets. */

const CACHE_NAME = 'dripl-v5';
const IMMUTABLE_PREFIX = '/_next/static/';
const PUBLIC_SHELLS = new Set(['/', '/canvas']);
const MAX_ENTRIES = 200;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches
      .keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(key => /^dripl-v\d+$/.test(key) && key !== CACHE_NAME)
            .map(key => caches.delete(key))
        )
      )
      .catch(() => undefined)
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  // A reload, byte range, or request that demands revalidation belongs to the browser.
  if (['no-store', 'no-cache', 'reload'].includes(request.cache) || request.headers.has('range')) {
    return;
  }

  if (url.pathname.startsWith(IMMUTABLE_PREFIX) && !url.search) {
    event.respondWith(serveImmutable(request));
  } else if (request.mode === 'navigate') {
    // React Server Component requests and capability URLs (including snapshot
    // parameters on /canvas) must never share the offline shell cache.
    event.respondWith(navigate(request, !url.search && PUBLIC_SHELLS.has(url.pathname)));
  }
});

function mayStore(response, immutable) {
  if (response.status !== 200 || response.redirected || response.type === 'opaque') return false;

  const control = (response.headers.get('Cache-Control') || '').toLowerCase();
  const directives = new Set(control.split(',').map(part => part.split('=')[0].trim()));
  if (['private', 'no-store', 'no-cache', 'must-revalidate'].some(value => directives.has(value))) {
    return false;
  }
  return !immutable || (directives.has('public') && directives.has('immutable'));
}

async function openCache() {
  return caches.open(CACHE_NAME).catch(() => undefined);
}

async function readCache(cache, request) {
  return cache?.match(request).catch(() => undefined);
}

async function storeResponse(cache, request, response, immutable) {
  if (!cache) return;
  try {
    if (mayStore(response, immutable)) {
      await cache.put(request, response.clone());
      const keys = await cache.keys();
      const excess = keys.length - MAX_ENTRIES;
      if (excess > 0) await Promise.all(keys.slice(0, excess).map(key => cache.delete(key)));
    } else if (!immutable) {
      // An online response can revoke permission to serve an older offline shell.
      await cache.delete(request);
    }
  } catch {
    // Quotas and unavailable storage must never replace a real network response.
  }
}

async function serveImmutable(request) {
  const cache = await openCache();
  const saved = await readCache(cache, request);
  if (saved) return saved;

  const response = await fetch(request);
  await storeResponse(cache, request, response, true);
  return response;
}

async function navigate(request, publicShell) {
  try {
    const response = await fetch(request);
    if (publicShell) await storeResponse(await openCache(), request, response, false);
    return response;
  } catch {
    if (publicShell) {
      const saved = await readCache(await openCache(), request);
      if (saved) return saved;
    }
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Cache-Control': 'no-store' },
    });
  }
}
