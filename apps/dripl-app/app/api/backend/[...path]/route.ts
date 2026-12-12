import { NextRequest, NextResponse } from 'next/server';
import { apiBaseUrl, apiCsrfUrl } from '@/lib/server/api-base-url';
import { bffClientHeaders } from '@/lib/server/bff-client';
import { hasAllowedOrigin } from '@/lib/server/origin';
import { SESSION_COOKIE, requestIsSecure } from '@/lib/server/session-cookie';

const readablePaths =
  /^(?:auth\/me|files(?:\/shared|\/[\w-]+)?|folders|rooms(?:\/[\w-]+|\/share\/[\w-]+)?|share\/[\w-]+(?:\/ws-ticket)?)$/;
const writablePaths = {
  POST: /^(?:auth\/(?:register|forgot-password|reset-password|verify-email|resend-verification|change-password|ws-ticket)|files(?:\/[\w-]+\/share)?|folders|rooms|images\/upload-grant)$/,
  PUT: /^(?:auth\/profile|rooms\/[\w-]+)$/,
  PATCH: /^(?:files|folders)\/[\w-]+$/,
  DELETE: /^(?:files\/[\w-]+(?:\/share)?|folders\/[\w-]+|rooms\/[\w-]+)$/,
};

type Context = { params: Promise<{ path: string[] }> };

function error(status: number, message: string): NextResponse {
  return NextResponse.json(
    { error: message },
    { status, headers: { 'Cache-Control': 'no-store' } }
  );
}

async function proxy(request: NextRequest, context: Context): Promise<Response> {
  const { path: segments } = await context.params;
  // Match segments before building a URL. Encoded separators or dot segments
  // must never turn into a different upstream route during URL normalization.
  if (segments.some(segment => !/^[\w-]+$/.test(segment))) return error(404, 'Not found');

  const path = segments.join('/');
  const method = request.method;
  const csrf = method === 'GET' && path === 'csrf-token';
  if (method === 'GET') {
    if (!csrf && !readablePaths.test(path)) return error(404, 'Not found');
  } else {
    if (!writablePaths[method as keyof typeof writablePaths]?.test(path)) {
      return error(404, 'Not found');
    }
    if (!hasAllowedOrigin(request)) return error(403, 'Forbidden origin');
  }

  const headers = new Headers({ accept: 'application/json', ...bffClientHeaders(request.headers) });
  for (const name of ['content-type', 'x-csrf-token']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const credentials = [SESSION_COOKIE, 'csrf-token'].flatMap(name => {
    const value = request.cookies.get(name)?.value;
    return value ? [`${name}=${encodeURIComponent(value)}`] : [];
  });
  if (credentials.length) headers.set('cookie', credentials.join('; '));

  try {
    const target = csrf ? apiCsrfUrl() : `${apiBaseUrl()}/${path}${request.nextUrl.search}`;
    const init: RequestInit & { duplex?: 'half' } = {
      method,
      headers,
      cache: 'no-store',
      redirect: 'manual',
      signal: request.signal,
    };
    if (request.body !== null) {
      init.body = request.body;
      init.duplex = 'half';
    }
    const upstream = await fetch(target, init);
    if (upstream.status >= 300 && upstream.status < 400)
      return error(502, 'Unexpected API redirect');

    if (csrf && upstream.ok) {
      const { token } = (await upstream.json()) as { token?: unknown };
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
        return error(502, 'Unable to initialize security token');
      }
      const response = NextResponse.json({ token }, { headers: { 'Cache-Control': 'no-store' } });
      response.cookies.set('csrf-token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: requestIsSecure(request),
        path: '/',
        maxAge: 24 * 60 * 60,
      });
      return response;
    }

    const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
    const retryAfter = upstream.headers.get('retry-after');
    if (retryAfter) responseHeaders.set('retry-after', retryAfter);
    if (upstream.status === 204)
      return new Response(null, { status: 204, headers: responseHeaders });
    if (!upstream.headers.get('content-type')?.startsWith('application/json')) {
      return error(502, 'Unexpected API response');
    }
    responseHeaders.set('Content-Type', 'application/json');
    responseHeaders.set('X-Content-Type-Options', 'nosniff');
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return error(503, 'API service unavailable');
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
