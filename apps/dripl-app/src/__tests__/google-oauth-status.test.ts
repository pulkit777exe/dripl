import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { GET } from '../../app/api/auth/google/status/route';

const API_ORIGIN = 'http://api.test:3002';
const CLIENT_ID = 'test-id-1234567890.apps.googleusercontent.com';
const fetchConfig = vi.fn();

describe('/api/auth/google/status', () => {
  beforeEach(() => {
    vi.stubEnv('HTTP_SERVER_URL', API_ORIGIN);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000/');
    vi.stubGlobal('fetch', fetchConfig);
    fetchConfig.mockResolvedValue(Response.json({ clientId: CLIENT_ID }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchConfig.mockReset();
  });

  it('reports the normalized redirect URI and only a prefix of the API client ID', async () => {
    const response = await GET();
    expect(await response.json()).toEqual({
      configured: true,
      redirectUri: 'http://localhost:3000/api/auth/google/callback',
      clientIdPrefix: CLIENT_ID.slice(0, 12),
    });
    expect(fetchConfig).toHaveBeenCalledWith(
      `${API_ORIGIN}/api/auth/google-config`,
      expect.anything()
    );
  });

  it('returns 503 when the API is unconfigured', async () => {
    fetchConfig.mockResolvedValue(
      Response.json({ error: 'GOOGLE_NOT_CONFIGURED' }, { status: 503 })
    );
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ configured: false });
  });

  it('returns 503 when the API is unreachable', async () => {
    fetchConfig.mockRejectedValue(new TypeError('fetch failed'));
    const response = await GET();
    expect(response.status).toBe(503);
  });
});
