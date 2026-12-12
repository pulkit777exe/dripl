import type request from 'supertest';

export function sessionTokenFromResponse(response: request.Response): string {
  const header = response.headers['set-cookie'] as string | string[] | undefined;
  const cookies = Array.isArray(header) ? header : header ? [header] : [];
  const sessionCookie = cookies.find(cookie => cookie.startsWith('dripl-session='));
  const match = sessionCookie?.match(/^dripl-session=([^;]+)/);
  if (!match?.[1]) throw new Error('dripl-session Set-Cookie was not returned');
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}
