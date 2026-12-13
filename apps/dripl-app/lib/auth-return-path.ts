export function authReturnPath(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.startsWith('//') || /[\\\t\r\n]/.test(value)) {
    return '/dashboard';
  }
  return value;
}
