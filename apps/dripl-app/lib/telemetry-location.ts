const IDENTIFYING_PATH_SEGMENT =
  /^(\/(?:api\/(?:backend\/)?(?:rooms\/share|share|canvas\/snapshots)|share|board|file|canvas|room|teams|verify-email|reset-password))\/[^/]+/i;

export function redactTelemetryPath(pathname: string): string {
  return pathname.replace(IDENTIFYING_PATH_SEGMENT, '$1/:token');
}

/** Accept the relative, absolute, and HTTP method-prefixed URLs the SDK records. */
export function redactTelemetryLocation(value: string | undefined): string | undefined {
  if (!value) return value;
  const match = /^((?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) )?(?=\/|(?:https?|wss?):\/\/)/i.exec(
    value
  );
  if (!match) return value;

  const method = match[1] ?? '';
  const location = value.slice(method.length);
  const relative = location.startsWith('/') && !location.startsWith('//');
  try {
    const url = new URL(location, 'https://telemetry.invalid');
    return `${method}${relative ? '' : url.origin}${redactTelemetryPath(url.pathname)}`;
  } catch {
    return undefined;
  }
}
