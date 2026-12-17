import { describe, expect, it } from 'vitest';
import { computeBackoffDelay, isRetryableHttpStatus } from './retry.js';

describe('Exponential Backoff with Full Jitter', () => {
  it('bounds delay within [0, min(capMs, baseMs * 2^(attempt - 1))]', () => {
    expect(computeBackoffDelay({ attempt: 1, baseMs: 500, capMs: 10000, rng: () => 1 })).toBe(500);
    expect(computeBackoffDelay({ attempt: 2, baseMs: 500, capMs: 10000, rng: () => 1 })).toBe(1000);
    expect(computeBackoffDelay({ attempt: 3, baseMs: 500, capMs: 10000, rng: () => 0.5 })).toBe(1000);
    expect(computeBackoffDelay({ attempt: 8, baseMs: 500, capMs: 10000, rng: () => 1 })).toBe(10000);
    expect(computeBackoffDelay({ attempt: 4, baseMs: 500, capMs: 10000, rng: () => 0 })).toBe(0);
  });

  it('classifies transient vs permanent HTTP status codes accurately', () => {
    expect(isRetryableHttpStatus(408)).toBe(true);
    expect(isRetryableHttpStatus(429)).toBe(true);
    expect(isRetryableHttpStatus(500)).toBe(true);
    expect(isRetryableHttpStatus(503)).toBe(true);
    expect(isRetryableHttpStatus(200)).toBe(false);
    expect(isRetryableHttpStatus(400)).toBe(false);
    expect(isRetryableHttpStatus(404)).toBe(false);
  });
});
