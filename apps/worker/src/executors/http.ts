import { isRetryableHttpStatus, redactSensitiveHeaders } from '@relayflow/shared';
import {
  SIGNATURE_HEADER_NAME,
  SsrfBlockedError,
  assertSafeWebhookUrl,
  signWebhookPayload,
} from '@relayflow/shared/security';
import type { StepExecutionContext, StepExecutionResult } from './types.js';

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_RESPONSE_SNIPPET_CHARS = 4096;

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(num)));
}

function parseRetryAfterHeader(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(60_000, Math.ceil(seconds * 1000));
  }
  return undefined;
}

async function readResponseSnippet(res: Response): Promise<Record<string, unknown>> {
  try {
    const rawText = await res.text();
    if (!rawText) return { empty: true };
    const clipped =
      rawText.length > MAX_RESPONSE_SNIPPET_CHARS
        ? `${rawText.slice(0, MAX_RESPONSE_SNIPPET_CHARS)}...`
        : rawText;
    try {
      const parsed = JSON.parse(clipped) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return { data: parsed };
    } catch {
      return { text: clipped };
    }
  } catch {
    return { unreadable: true };
  }
}

function normalizeStringHeaders(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && k.trim().length > 0) {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

/**
 * Dispatches an outbound HTTP webhook with runtime SSRF protection, Lua token-bucket
 * rate limiting, circuit breaker checks, HMAC-SHA256 signing, and AbortController timeout.
 */
export async function executeHttpStep(ctx: StepExecutionContext): Promise<StepExecutionResult> {
  const { config, env } = ctx;
  const rawUrl = typeof config.url === 'string' ? config.url.trim() : '';
  const maxRetries = clampNumber(config.maxRetries, 3, 0, 10);
  const backoffBaseMs = clampNumber(config.backoffBaseMs, 500, 50, 10_000);
  const timeoutMs = clampNumber(config.timeoutMs, 5000, 100, 30_000);

  if (!rawUrl) {
    return {
      kind: 'FAILED',
      retryable: false,
      latencyMs: 0,
      maxRetries: 0,
      errorMessage: `HTTP node "${ctx.nodeKey}" has no target URL configured.`,
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = await assertSafeWebhookUrl(rawUrl, {
      selfOrigin: env.PUBLIC_API_URL,
      allowMockSinkOrigin: env.DEMO_MODE ? env.PUBLIC_API_URL : undefined,
    });
  } catch (err) {
    const message =
      err instanceof SsrfBlockedError
        ? err.message
        : `Blocked or invalid webhook URL "${rawUrl}"`;
    return {
      kind: 'FAILED',
      retryable: false,
      latencyMs: 0,
      maxRetries: 0,
      errorMessage: message,
    };
  }

  const method =
    typeof config.method === 'string' && ALLOWED_METHODS.has(config.method.toUpperCase())
      ? config.method.toUpperCase()
      : 'POST';

  const targetHost = parsedUrl.host;
  const effectiveRps = clampNumber(config.rateLimitRps, ctx.workflowRateLimitRps, 1, 1000);

  // 1. Atomic Token-Bucket Rate Limiter (keyed per workflow + destination host)
  const rl = await ctx.rateLimiter.consume(`wf:${ctx.workflowId}:${targetHost}`, effectiveRps);
  if (!rl.allowed) {
    return {
      kind: 'DEFER',
      reason: 'RATE_LIMITED',
      delayMs: rl.retryAfterMs,
      targetHost,
      errorMessage: `Rate limit reached (${effectiveRps} req/s) for ${targetHost}; rescheduled in ${rl.retryAfterMs}ms.`,
    };
  }

  // 2. Distributed Circuit Breaker check per destination host
  const cb = await ctx.circuitBreaker.acquirePermission(targetHost);
  if (!cb.allowed) {
    return {
      kind: 'DEFER',
      reason: 'CIRCUIT_OPEN',
      delayMs: cb.retryAfterMs,
      targetHost,
      errorMessage: `Circuit breaker ${cb.state} for ${targetHost}; probing after ${cb.retryAfterMs}ms.`,
    };
  }

  const hasBody = method !== 'GET';
  const rawBody = hasBody ? JSON.stringify(ctx.inputPayload ?? {}) : '';

  const headers: Record<string, string> = {
    'content-type':
      typeof config.contentType === 'string' ? config.contentType : 'application/json',
    'x-relayflow-run-id': ctx.runId,
    'x-relayflow-node-key': ctx.nodeKey,
    'x-relayflow-attempt': String(ctx.attemptNo),
    ...normalizeStringHeaders(config.headers),
    ...normalizeStringHeaders(ctx.overrideHeaders),
  };

  if (config.signHmac !== false) {
    const timestampSec = Math.floor(Date.now() / 1000);
    headers[SIGNATURE_HEADER_NAME] = signWebhookPayload(
      env.HMAC_MASTER_SECRET,
      timestampSec,
      rawBody,
    );
  }

  const loggedHeaders = redactSensitiveHeaders(headers);
  const loggedBody = hasBody ? ctx.inputPayload : undefined;
  const fetchFn = ctx.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();

  try {
    const res = await fetchFn(parsedUrl.toString(), {
      method,
      headers,
      body: hasBody ? rawBody : undefined,
      signal: controller.signal,
      redirect: 'manual',
    });

    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const responseBody = await readResponseSnippet(res);

    if (res.status >= 300 && res.status < 400) {
      return {
        kind: 'FAILED',
        retryable: false,
        httpStatus: res.status,
        latencyMs,
        requestHeaders: loggedHeaders,
        requestBody: loggedBody,
        responseBody,
        maxRetries: 0,
        errorMessage: `HTTP ${res.status} redirect blocked by RelayFlow SSRF policy`,
      };
    }

    if (res.ok) {
      await ctx.circuitBreaker.recordSuccess(targetHost);
      return {
        kind: 'SUCCEEDED',
        outputPayload: ctx.inputPayload,
        httpStatus: res.status,
        latencyMs,
        requestHeaders: loggedHeaders,
        requestBody: loggedBody,
        responseBody,
      };
    }

    const retryable = isRetryableHttpStatus(res.status);
    // Trip circuit breaker only on upstream/server faults (5xx / 408), not client 4xx/429 throttling
    if (res.status >= 500 || res.status === 408) {
      await ctx.circuitBreaker.recordFailure(targetHost);
    }

    const retryAfterMs = parseRetryAfterHeader(res.headers.get('retry-after'));

    return {
      kind: 'FAILED',
      retryable,
      httpStatus: res.status,
      latencyMs,
      requestHeaders: loggedHeaders,
      requestBody: loggedBody,
      responseBody,
      retryAfterMs,
      backoffBaseMs,
      maxRetries,
      errorMessage: `Webhook delivery failed with HTTP ${res.status} from ${targetHost}`,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    await ctx.circuitBreaker.recordFailure(targetHost);

    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const message = isTimeout
      ? `HTTP request timed out after ${timeoutMs}ms (${targetHost})`
      : err instanceof Error
        ? `Network error delivering webhook to ${targetHost}: ${err.message}`
        : `Unknown network error delivering webhook to ${targetHost}`;

    return {
      kind: 'FAILED',
      retryable: true,
      latencyMs,
      requestHeaders: loggedHeaders,
      requestBody: loggedBody,
      backoffBaseMs,
      maxRetries,
      errorMessage: message,
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}
