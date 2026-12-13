export function apiBaseUrl(): string {
  const configured =
    process.env.HTTP_SERVER_URL ??
    process.env.API_SERVER_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'http://localhost:3002';
  const base = configured.replace(/\/+$/, '');
  return base.endsWith('/api') ? base : `${base}/api`;
}

export function apiCsrfUrl(): string {
  return `${apiBaseUrl().slice(0, -4)}/csrf-token`;
}
