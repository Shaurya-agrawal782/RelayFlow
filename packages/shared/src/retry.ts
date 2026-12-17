export interface BackoffOptions {
  /** 1-indexed retry attempt (1 = first retry after initial failure). */
  attempt: number;
  /** Base delay in milliseconds (default 500ms). */
  baseMs?: number;
  /** Maximum backoff ceiling in milliseconds (default 30,000ms). */
  capMs?: number;
  /** Optional deterministic RNG for testing (defaults to Math.random). */
  rng?: () => number;
}

/**
 * Computes Exponential Backoff with Full Jitter:
 *   delay = random(0, min(capMs, baseMs * 2^(attempt - 1)))
 * Prevents synchronized retry storms when recovering downstream endpoints.
 */
export function computeBackoffDelay({
  attempt,
  baseMs = 500,
  capMs = 30_000,
  rng = Math.random,
}: BackoffOptions): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const safeBase = Math.max(1, baseMs);
  const safeCap = Math.max(safeBase, capMs);
  const ceiling = Math.min(safeCap, safeBase * Math.pow(2, safeAttempt - 1));
  const sample = Math.min(1, Math.max(0, rng()));
  return Math.round(sample * ceiling);
}

/**
 * Returns true if an HTTP status code represents a transient failure eligible for retry.
 */
export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}
