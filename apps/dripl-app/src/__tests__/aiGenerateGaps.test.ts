import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { signToken } from '@dripl/utils/auth';

const mockGenerateContent = vi.fn();
const mockLimit = vi.fn();

const { limiterState } = vi.hoisted(() => ({
  limiterState: {
    constructionFails: false,
    constructions: 0,
  },
}));

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent: mockGenerateContent };
    }
  },
}));

vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class {
    static slidingWindow() {
      return {};
    }

    constructor() {
      if (limiterState.constructionFails) throw new Error('redis is misconfigured');
      limiterState.constructions += 1;
    }

    limit = mockLimit;
  },
}));

vi.mock('@upstash/redis', () => ({ Redis: class {} }));

const KNOWN_USERS = ['user-123', 'long-subject-user'];

const { sessionStore } = vi.hoisted(() => ({
  sessionStore: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        KNOWN_USERS.includes(where.id) ? { tokenVersion: 0 } : null,
      update: async () => ({ tokenVersion: 0 }),
    },
  },
}));

vi.mock('@dripl/db', async () => {
  const { revocationExports } = await import('./helpers/revocation');
  return { ...(await revocationExports(sessionStore as never)) };
});

const TEST_JWT_SECRET = 'test-jwt-secret-for-ai-generate-gaps';
const MAX_PROMPT_LENGTH = 2_000;
const MAX_REQUEST_BYTES = 32 * 1024;
const MAX_AI_ELEMENTS = 100;

const GOOD_ELEMENT = '{"type":"rectangle","x":100,"y":100,"width":120,"height":80}';

function modelOutputWithBadArrows(count: number): string {
  const bad = Array.from(
    { length: count },
    () => '{"type":"arrow","x":1,"y":2,"points":[["x",1]]}'
  );
  return `[${GOOD_ELEMENT},${bad.join(',')}]`;
}

function makeRequest(
  body: BodyInit,
  options?: { headers?: Record<string, string>; userId?: string; signal?: AbortSignal }
) {
  const userId = options?.userId ?? 'user-123';
  return new NextRequest('http://localhost:3000/api/ai/generate', {
    method: 'POST',
    body,
    signal: options?.signal,
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      cookie: `dripl-session=${signToken(userId, 0)}`,
      ...options?.headers,
    },
  });
}

describe('/api/ai/generate — gate ordering, retry and upstream classification', () => {
  let routeModule: {
    POST: (request: NextRequest) => Promise<Response>;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockLimit.mockReset();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValue({
      response: { text: () => `[${GOOD_ELEMENT}]` },
    });
    mockLimit.mockResolvedValue({ success: true, reset: Date.now() + 60_000 });
    vi.resetModules();
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    vi.stubEnv('GEMINI_API_KEY', 'test-api-key');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    routeModule = await import('@/app/api/ai/generate/route');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    vi.stubEnv('GEMINI_API_KEY', 'test-api-key');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000');
    vi.stubEnv('FRONTEND_URL', 'http://localhost:3000');
  });

  it('answers 503 AUTH_CONFIG_ERROR with no JWT secret, before authenticating anyone', async () => {
    const request = makeRequest(JSON.stringify({ prompt: 'hello' }));
    vi.stubEnv('JWT_SECRET', '');

    const response = await routeModule.POST(request);

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('AUTH_CONFIG_ERROR');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('answers 503 CONFIG_ERROR with no Gemini key and never calls the model', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('CONFIG_ERROR');
  });

  it('answers 503 RATE_LIMIT_UNAVAILABLE, and spends nothing, when the limiter cannot be built', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example.test');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'redis-token');
    mockLimit.mockRejectedValue(new Error('redis unreachable'));

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe('RATE_LIMIT_UNAVAILABLE');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('spends the call when the shared limiter approves it', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example.test');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'redis-token');
    mockLimit.mockResolvedValue({ success: true, reset: Date.now() + 60_000 });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(200);
    expect(mockLimit).toHaveBeenCalledWith('user:user-123');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('refuses a declared content-length over 32 kB even when the body is small', async () => {
    const response = await routeModule.POST(
      makeRequest(JSON.stringify({ prompt: 'hello' }), {
        headers: { 'content-length': String(MAX_REQUEST_BYTES + 1) },
      })
    );

    expect(response.status).toBe(413);
    expect((await response.json()).code).toBe('PAYLOAD_TOO_LARGE');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON without calling the model', async () => {
    const response = await routeModule.POST(makeRequest('{"prompt": '));

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('VALIDATION_ERROR');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('refuses a prompt over the 2000-character cap without calling the model', async () => {
    const overLimit = await routeModule.POST(
      makeRequest(JSON.stringify({ prompt: 'a'.repeat(MAX_PROMPT_LENGTH + 1) }))
    );

    expect(overLimit.status).toBe(400);
    expect((await overLimit.json()).code).toBe('VALIDATION_ERROR');
    expect(mockGenerateContent).not.toHaveBeenCalled();

    mockGenerateContent.mockResolvedValue({
      response: { text: () => `[${GOOD_ELEMENT}]` },
    });
    const atLimit = await routeModule.POST(
      makeRequest(JSON.stringify({ prompt: 'a'.repeat(MAX_PROMPT_LENGTH) }))
    );
    expect(atLimit.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('refuses a token whose subject is longer than 200 characters', async () => {
    const response = await routeModule.POST(
      makeRequest(JSON.stringify({ prompt: 'hello' }), { userId: 'u'.repeat(201) })
    );

    expect(response.status).toBe(401);
    expect((await response.json()).code).toBe('AUTH_REQUIRED');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('retries once on a transient upstream 503 and succeeds', async () => {
    mockGenerateContent
      .mockRejectedValueOnce({ status: 503, message: 'The service is currently unavailable' })
      .mockResolvedValueOnce({ response: { text: () => `[${GOOD_ELEMENT}]` } });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(200);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  it('gives up on a second transient failure instead of retrying again', async () => {
    mockGenerateContent.mockRejectedValue({ status: 503, message: 'The service is unavailable' });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(response.status).toBe(502);
  });

  it('stops a pending retry backoff with 499 when the client disconnects mid-wait', async () => {
    const controller = new AbortController();
    mockGenerateContent.mockRejectedValue({ status: 503, message: 'The service is unavailable' });

    const pending = routeModule.POST(
      makeRequest(JSON.stringify({ prompt: 'hello' }), { signal: controller.signal })
    );
    await vi.waitFor(() => expect(mockGenerateContent).toHaveBeenCalledTimes(1));
    controller.abort();

    const response = await pending;

    expect(response.status).toBe(499);
    expect((await response.json()).code).toBe('REQUEST_ABORTED');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('classifies an upstream API-key failure as 502 AUTH_ERROR', async () => {
    mockGenerateContent.mockRejectedValue({ status: 400, message: 'API key not valid' });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe('AUTH_ERROR');
  });

  it.each([
    ['quota exhaustion', 'Quota exceeded for quota metric: GenerateContent'],
    ['a resource-exhausted code', 'RESOURCE_EXHAUSTED: token count limit'],
    ['a billing problem', 'Billing account is inactive'],
  ])('classifies %s as 429 QUOTA_ERROR rather than an upstream rate limit', async (_l, message) => {
    mockGenerateContent.mockRejectedValue({ status: 429, message });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('QUOTA_ERROR');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('classifies an upstream 429 with no quota wording as UPSTREAM_RATE_LIMIT', async () => {
    mockGenerateContent.mockRejectedValue({ status: 429, message: 'Too many requests' });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBe(429);
    expect((await response.json()).code).toBe('UPSTREAM_RATE_LIMIT');
  });

  it('classifies an unrecognised upstream failure as 502 INTERNAL_ERROR', async () => {
    mockGenerateContent.mockRejectedValue(new Error('socket hang up for prompt "top secret"'));

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'top secret' })));
    const raw = await response.text();

    expect(response.status).toBe(502);
    expect(JSON.parse(raw).code).toBe('INTERNAL_ERROR');
    expect(raw).not.toContain('socket hang up');
    expect(raw).not.toContain('top secret');
  });

  it('refuses a diagram the model returned as an empty array', async () => {
    mockGenerateContent.mockResolvedValue({ response: { text: () => '[]' } });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'hello' })));

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect((await response.json()).code).toBe('AI_RESPONSE_ERROR');
  });

  it('reports how many elements the model produced badly', async () => {
    mockGenerateContent.mockResolvedValue({
      response: { text: () => modelOutputWithBadArrows(3) },
    });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'arrows' })));

    const body = await response.json();
    expect(body.warnings[0]).toBe('3 elements could not be rendered. Try rephrasing your prompt.');
  });

  it('says the diagram was simplified when the model exceeded the element cap', async () => {
    const tooMany = `[${Array.from({ length: MAX_AI_ELEMENTS + 5 }, () => GOOD_ELEMENT).join(',')}]`;
    mockGenerateContent.mockResolvedValue({ response: { text: () => tooMany } });

    const response = await routeModule.POST(makeRequest(JSON.stringify({ prompt: 'big' })));
    const body = await response.json();

    expect(body.elements).toHaveLength(MAX_AI_ELEMENTS);
    expect(body.warnings).toContain(
      'The diagram was simplified because it contained too many elements.'
    );
  });
});
