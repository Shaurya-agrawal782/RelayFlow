const SENSITIVE_HEADER_PATTERN = /(authorization|cookie|secret|password|token|api[-_]?key)/i;
const SAFE_TRACING_HEADERS = new Set([
  'x-relayflow-sig',
  'x-relayflow-run-id',
  'x-relayflow-node-key',
  'x-relayflow-attempt',
]);

/**
 * Masks credential/secret HTTP headers before persisting to DB or returning API responses.
 */
export function redactSensitiveHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    out[key] =
      !SAFE_TRACING_HEADERS.has(lower) && SENSITIVE_HEADER_PATTERN.test(lower)
        ? '***redacted***'
        : value;
  }
  return out;
}

/**
 * Redacts sensitive header entries nested inside a WorkflowNode config object (non-mutating).
 */
export function redactWorkflowNodeConfig(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const rawHeaders = config.headers;
  if (!rawHeaders || typeof rawHeaders !== 'object' || Array.isArray(rawHeaders)) {
    return config;
  }
  const stringHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
    if (v !== undefined && v !== null) {
      stringHeaders[k] = String(v);
    }
  }
  return {
    ...config,
    headers: redactSensitiveHeaders(stringHeaders),
  };
}
