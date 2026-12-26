import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@upstash/redis', () => ({ Redis: class FakeRedis {} }));
vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class FakeRatelimit {
    static slidingWindow() {
      return {};
    }
    async limit() {
      return { success: true, remaining: 999, reset: Date.now() + 60_000 };
    }
  },
}));

const { findUnique, queryRaw } = vi.hoisted(() => ({
  findUnique: vi.fn(async () => null),
  queryRaw: vi.fn(async () => [{ ok: 1 }]),
}));

vi.mock('@dripl/db', () => ({
  db: { file: { findUnique }, $queryRaw: queryRaw },
  initializeDb: async () => {},
}));

import { createApp, generalRateLimit } from '../app';
import { logger } from '../logger';

const TOKEN_PATH = '/api/share/some-token/ws-ticket';

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
let app: ReturnType<typeof createApp>;

function eventsOf(spy: ReturnType<typeof vi.spyOn>): Array<string | undefined> {
  return (spy.mock.calls as unknown[][]).map(
    call => (call[0] as { event?: string } | undefined)?.event
  );
}

function errorWithStatus(status: number, message: string): Error {
  const error = new Error(message);
  (error as Error & { status: number }).status = status;
  return error;
}

function errorWithType(type: string, message: string): Error {
  const error = new Error(message);
  (error as Error & { type: string }).type = type;
  return error;
}

async function throwFromRoute(thrown: unknown): Promise<request.Response> {
  findUnique.mockRejectedValueOnce(thrown);
  return request(app).get(TOKEN_PATH);
}

beforeEach(() => {
  warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
  findUnique.mockResolvedValue(null);
  app = createApp();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('classifyOperationalError — a service exception carrying 4xx is still a bug', () => {
  it('logs a thrown error carrying status 403 as a server fault, not a client error', async () => {
    const res = await throwFromRoute(errorWithStatus(403, 'Forbidden by the storage driver'));

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('INTERNAL_ERROR');
    expect(eventsOf(error)).toContain('http_server_error');
    expect(eventsOf(warn)).not.toContain('http_client_error');
  });

  it('never reclassifies a thrown error on the strength of its status alone', async () => {
    const statuses = [400, 401, 403, 404, 409, 410, 422, 429, 499];

    for (const status of statuses) {
      const res = await throwFromRoute(errorWithStatus(status, `service failure ${status}`));
      expect(res.status, `status ${status} must not become the response status`).toBe(500);
    }

    expect(eventsOf(error).filter(event => event === 'http_server_error')).toHaveLength(
      statuses.length
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not treat a 5xx-carrying error as the client’s either', async () => {
    const res = await throwFromRoute(errorWithStatus(503, 'upstream unavailable'));

    expect(res.status).toBe(500);
    expect(eventsOf(error)).toContain('http_server_error');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('classifyOperationalError — only the two documented markers count', () => {
  it('still classifies the documented client-caused rejections as the client’s', async () => {
    const markers: Array<[string, Error]> = [
      ['entity.parse.failed', errorWithType('entity.parse.failed', 'Unexpected token }')],
      ['entity.too.large', errorWithType('entity.too.large', 'request entity too large')],
      ['request.aborted', errorWithType('request.aborted', 'request aborted')],
      ['parameters.too.many', errorWithType('parameters.too.many', 'too many parameters')],
      ['cors', new Error('CORS: origin http://evil.example not allowed')],
    ];

    for (const [label, thrown] of markers) {
      const res = await throwFromRoute(thrown);
      expect(res.status, label).toBe(500);
    }

    expect(eventsOf(warn).filter(event => event === 'http_client_error')).toHaveLength(
      markers.length
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN_PATH);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('http://evil.example');
    expect(error).not.toHaveBeenCalled();
  });

  it('does not classify an unknown `type` marker as the client’s', async () => {
    const res = await throwFromRoute(errorWithType('validation.failed', 'a domain error'));

    expect(res.status).toBe(500);
    expect(eventsOf(error)).toContain('http_server_error');
    expect(eventsOf(warn)).not.toContain('http_client_error');
  });

  it('does not classify an error that merely mentions the CORS phrase mid-message', async () => {
    const res = await throwFromRoute(new Error('proxy rejected: CORS: origin policy failed'));

    expect(res.status).toBe(500);
    expect(eventsOf(error)).toContain('http_server_error');
    expect(eventsOf(warn)).not.toContain('http_client_error');
  });

  it('does not classify an object-valued `type` marker as the client’s', async () => {
    const thrown = new Error('a domain error');
    (thrown as Error & { type: unknown }).type = { name: 'entity.parse.failed' };

    const res = await throwFromRoute(thrown);

    expect(res.status).toBe(500);
    expect(eventsOf(error)).toContain('http_server_error');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the terminal handler’s response contract is independent of the classification', () => {
  it('answers 500 INTERNAL_ERROR for a client-caused rejection and a server fault alike', async () => {
    const client = await throwFromRoute(errorWithType('entity.parse.failed', 'Unexpected token'));
    const server = await throwFromRoute(new Error('a genuine fault'));

    expect(client.body).toEqual({
      error: 'INTERNAL_ERROR',
      message: 'Internal server error',
      statusCode: 500,
    });
    expect(server.body).toEqual(client.body);
  });

  it('does not attach a stack to the client-caused branch', async () => {
    await throwFromRoute(errorWithType('entity.parse.failed', 'Unexpected token'));

    const record = warn.mock.calls[0]?.[0] as { stack?: unknown } | undefined;
    expect(record).toBeDefined();
    expect(record?.stack).toBeUndefined();
  });

  it('attaches the stack to the server-fault branch', async () => {
    await throwFromRoute(new Error('a genuine fault'));

    const record = error.mock.calls[0]?.[0] as { stack?: unknown } | undefined;
    expect(record).toBeDefined();
    expect(typeof record?.stack).toBe('string');
    expect(String(record?.stack)).toContain('a genuine fault');
  });
});

describe('liveness and readiness stay separated under the real composition', () => {
  it('answers /live with 200 even when the database cannot be reached', async () => {
    queryRaw.mockRejectedValue(new Error('connection refused'));

    const live = await request(app).get('/live');
    const health = await request(app).get('/health');

    expect(live.status).toBe(200);
    expect(live.body.status).toBe('ok');
    expect(health.status).toBe(503);
    expect(health.body).toMatchObject({ status: 'error', message: 'Database unreachable' });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('does not charge /live against the caller’s rate limit', async () => {
    const limited = vi.spyOn(generalRateLimit, 'limit');

    await request(app).get('/live');

    expect(limited).not.toHaveBeenCalled();
  });

  it('charges an ordinary route against the caller’s rate limit', async () => {
    const limited = vi.spyOn(generalRateLimit, 'limit');

    const res = await request(app).get('/api/files');

    expect(limited).toHaveBeenCalled();
    expect(res.status).toBe(401);
  });
});

describe('the general rate limiter refuses an over-budget caller', () => {
  async function appWithItsOwnBudget(): Promise<ReturnType<typeof createApp>> {
    vi.resetModules();
    const fresh = await import('../app');
    return fresh.createApp();
  }

  async function exhaust(budget: ReturnType<typeof createApp>): Promise<request.Response> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const res = await request(budget).get('/api/files');
      if (res.status === 429) return res;
    }
    throw new Error('the general rate limiter never refused this caller');
  }

  it('does not charge /live, /health or /metrics against a caller’s rate limit', async () => {
    const budget = await appWithItsOwnBudget();
    expect((await exhaust(budget)).status).toBe(429);

    for (const path of ['/live', '/health', '/metrics']) {
      const res = await request(budget).get(path);
      expect(res.status, `${path} must not be rate limited`).not.toBe(429);
    }
  });

  it('does not charge internal ticket validation against the public rate limit', async () => {
    const budget = await appWithItsOwnBudget();
    expect((await exhaust(budget)).status).toBe(429);

    const res = await request(budget)
      .post('/internal/validate-ticket')
      .send({ ticket: 'anything' });
    expect(res.status).toBe(403);
  });

  it('answers a rate-limited request with Retry-After of at least one second', async () => {
    const refusal = await exhaust(await appWithItsOwnBudget());

    expect(refusal.status).toBe(429);
    expect(refusal.body).toEqual({
      error: 'RATE_LIMITED',
      message: 'Rate limit exceeded',
      statusCode: 429,
    });
    const retryAfter = Number(refusal.headers['retry-after']);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
  });
});

describe('the unauthenticated root and metrics endpoints', () => {
  it('exposes only process-level facts on / and /metrics', async () => {
    const root = await request(app).get('/');
    const metrics = await request(app).get('/metrics');

    expect(root.status).toBe(200);
    expect(Object.keys(root.body).sort()).toEqual(['service', 'status']);
    expect(root.body).toEqual({ service: 'dripl-http', status: 'ok' });

    expect(metrics.status).toBe(200);
    expect(Object.keys(metrics.body).sort()).toEqual(['imageStorage', 'memoryUsageMB', 'uptime']);
    expect(metrics.body.imageStorage).toBe('filesystem');
  });

  it('issues a CSRF token the double-submit check accepts on the pair it hands out', async () => {
    const issued = await request(app).get('/csrf-token');

    expect(issued.status).toBe(200);
    expect(issued.body.token).toMatch(/^[0-9a-f]{64}$/);
    expect(String(issued.headers['set-cookie']?.[0] ?? '')).toContain('csrf-token=');

    const cookie = issued.headers['set-cookie']?.[0]?.split(';')[0] ?? '';
    const accepted = await request(app)
      .post('/api/auth/login')
      .set('Cookie', [cookie])
      .set('x-csrf-token', issued.body.token)
      .send({ email: 'nobody@example.com', password: 'x' });
    expect(accepted.status).not.toBe(403);
  });
});
