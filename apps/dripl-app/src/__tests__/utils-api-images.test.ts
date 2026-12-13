import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(body: unknown, init: { status?: number } = {}): Response {
  const status = init.status ?? 200;
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (text === '') throw new SyntaxError('Unexpected end of JSON input');
      return JSON.parse(text) as unknown;
    },
    blob: async () => new Blob([text]),
    clone: () => jsonResponse(body, init),
  } as unknown as Response;
}

const PNG = () => new File(['bytes'], 'a.png', { type: 'image/png' });

const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  if (originalApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  else process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadImagesModule(apiUrl?: string) {
  if (apiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
  else process.env.NEXT_PUBLIC_API_URL = apiUrl;
  return import('@/utils/api/images');
}

async function stubServer(response: Response, grantResponse = jsonResponse({ grant: 'grant' })) {
  const fetchMock = vi.fn().mockResolvedValueOnce(grantResponse).mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetchMock);
  const { apiClient } = await import('@/lib/api');
  vi.spyOn(apiClient, 'getCsrfToken').mockResolvedValue('csrf-token');
  return fetchMock;
}

describe('uploadImage: URL construction', () => {
  it.each([
    [undefined, 'http://localhost:3002/api/images/upload'],
    ['https://api.example.com/api/', 'https://api.example.com/api/images/upload'],
  ])(
    'requests an app-origin grant before sending bytes to public API %s',
    async (apiUrl, uploadUrl) => {
      const fetchMock = await stubServer(jsonResponse({ id: 'a.png', url: 'u', size: 1 }));
      const { uploadImage } = await loadImagesModule(apiUrl);
      await expect(uploadImage(PNG())).resolves.toEqual({ id: 'a.png', url: 'u', size: 1 });
      expect(fetchMock.mock.calls[0]![0]).toBe('/api/backend/images/upload-grant');
      expect(fetchMock.mock.calls[1]![0]).toBe(uploadUrl);
    }
  );
});

describe('uploadImage: request shape', () => {
  it('POSTs the raw File as the body, not a multipart envelope', async () => {
    const fetchMock = await stubServer(jsonResponse({ id: 'a.png', url: 'u', size: 1 }));
    const { uploadImage } = await loadImagesModule();
    const file = PNG();

    await uploadImage(file);

    const grantRequest = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(grantRequest.body).toBe(JSON.stringify({ size: file.size, contentType: file.type }));
    expect(grantRequest.credentials).toBe('include');
    expect(new Headers(grantRequest.headers).get('x-csrf-token')).toBe('csrf-token');

    const init = fetchMock.mock.calls[1]![1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.body).toBe(file);
    expect(init.credentials).toBe('omit');
    expect(init.redirect).toBe('error');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('image/png');
    expect(headers.Authorization).toBe('Bearer grant');
    expect(headers['x-csrf-token']).toBeUndefined();
  });

  it('sends the file mime through verbatim, including a parameterised one', async () => {
    const fetchMock = await stubServer(jsonResponse({ id: 'a.png', url: 'u', size: 1 }));
    const { uploadImage } = await loadImagesModule();
    await uploadImage(new File(['x'], 'a.png', { type: 'image/png; charset=binary' }));
    const headers = fetchMock.mock.calls[1]![1]!.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('image/png; charset=binary');
  });

  it('fetches the CSRF token through the shared api client, so both agree on it', async () => {
    await stubServer(jsonResponse({ id: 'a.png', url: 'u', size: 1 }));
    const { apiClient } = await import('@/lib/api');
    const getCsrfToken = vi.spyOn(apiClient, 'getCsrfToken');
    vi.mocked(getCsrfToken).mockResolvedValue('shared-token');
    const { uploadImage } = await loadImagesModule();
    await uploadImage(PNG());
    expect(getCsrfToken).toHaveBeenCalledTimes(1);
    expect(getCsrfToken).toHaveBeenCalledWith();
  });

  it('propagates a CSRF failure rather than uploading without a token', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const { apiClient } = await import('@/lib/api');
    vi.spyOn(apiClient, 'getCsrfToken').mockRejectedValue(
      new Error('Failed to initialize security token')
    );
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('Failed to initialize security token');
    expect(globalThis.fetch as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();
  });

  it('returns the parsed body on success, including the 201 the server sends', async () => {
    const payload = { id: 'f.png', url: 'http://x/f.png', size: 4096 };
    await stubServer(jsonResponse(payload, { status: 201 }));
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).resolves.toEqual(payload);
  });

  it('surfaces a grant rejection before sending any bytes', async () => {
    const fetchMock = await stubServer(
      jsonResponse({}),
      jsonResponse({ message: 'Image too large. Maximum size is 10MB.' }, { status: 413 })
    );
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('Image too large. Maximum size is 10MB.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('uploadImage: error mapping', () => {
  it('surfaces the human message, not the machine code', async () => {
    await stubServer(
      jsonResponse(
        {
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Image too large. Maximum size is 10MB.',
          statusCode: 413,
        },
        { status: 413 }
      )
    );
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('Image too large. Maximum size is 10MB.');
  });

  it('agrees with lib/api.ts on which field is the message', async () => {
    await stubServer(
      jsonResponse(
        { error: 'INVALID_CONTENT_TYPE', message: 'Allowed: png, jpeg, gif, webp' },
        { status: 400 }
      )
    );
    const { uploadImage } = await loadImagesModule();
    const imagesError = await uploadImage(PNG()).then(
      () => {
        throw new Error('expected a rejection');
      },
      (e: unknown) => e as Error
    );
    expect(imagesError.message).toBe('Allowed: png, jpeg, gif, webp');
  });

  it('falls back to the machine code when the server sends no message', async () => {
    await stubServer(jsonResponse({ error: 'NOT_FOUND' }, { status: 404 }));
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('NOT_FOUND');
  });

  it('falls back to the status code when the body carries neither field', async () => {
    await stubServer(jsonResponse({}, { status: 500 }));
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('Upload failed: 500');
  });

  it('falls back to the status code when the error body is not JSON at all', async () => {
    await stubServer({
      ok: false,
      status: 502,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    } as unknown as Response);
    const { uploadImage } = await loadImagesModule();
    await expect(uploadImage(PNG())).rejects.toThrow('Upload failed: 502');
  });

  it('never rejects with a raw Response', async () => {
    const response = jsonResponse({ error: 'X', message: 'boom' }, { status: 400 });
    await stubServer(response);
    const { uploadImage } = await loadImagesModule();
    const error = await uploadImage(PNG()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBe(response);
    expect((error as { json?: unknown }).json).toBeUndefined();
  });
});

describe('getImageUrl', () => {
  it('builds the download URL from the API base and the id', async () => {
    const { getImageUrl } = await loadImagesModule();
    expect(getImageUrl('abc.png')).toBe('http://localhost:3002/api/images/abc.png');
  });

  it('percent-encodes the id, so a traversal cannot escape the path', async () => {
    const { getImageUrl } = await loadImagesModule();
    expect(getImageUrl('../../secret')).toBe('http://localhost:3002/api/images/..%2F..%2Fsecret');
    expect(getImageUrl('a b.png')).toBe('http://localhost:3002/api/images/a%20b.png');
  });

  it('encodes a query separator so it cannot add a parameter', async () => {
    const { getImageUrl } = await loadImagesModule();
    expect(getImageUrl('a.png?x=1')).toBe('http://localhost:3002/api/images/a.png%3Fx%3D1');
  });
});

describe('fetchImageBlob', () => {
  it('GETs the image using its public URL and returns the blob', async () => {
    const blob = new Blob(['bytes'], { type: 'image/png' });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, blob: async () => blob });
    vi.stubGlobal('fetch', fetchMock);
    const { fetchImageBlob } = await loadImagesModule();
    await expect(fetchImageBlob('abc.png')).resolves.toBe(blob);
    expect(fetchMock.mock.calls[0]![0]).toBe('http://localhost:3002/api/images/abc.png');
    expect(fetchMock.mock.calls[0]![1]).toEqual({ credentials: 'omit' });
  });

  it('reports the status code when the download fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404, blob: async () => new Blob() })
    );
    const { fetchImageBlob } = await loadImagesModule();
    await expect(fetchImageBlob('gone.png')).rejects.toThrow('Failed to fetch image: 404');
  });

  it('never resolves with a raw Response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500, blob: async () => new Blob() })
    );
    const { fetchImageBlob } = await loadImagesModule();
    const error = await fetchImageBlob('x.png').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as { blob?: unknown }).blob).toBeUndefined();
  });
});
