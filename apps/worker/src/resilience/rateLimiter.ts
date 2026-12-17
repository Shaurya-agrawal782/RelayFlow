import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';

export interface RateLimitConsumeResult {
  allowed: boolean;
  remainingTokens: number;
  retryAfterMs: number;
}

export interface TokenBucketConsumeOptions {
  capacity?: number;
  tokens?: number;
  nowMs?: number;
}

export interface TokenBucketRateLimiter {
  consume: (
    scopeKey: string,
    ratePerSec: number,
    options?: TokenBucketConsumeOptions,
  ) => Promise<RateLimitConsumeResult>;
}

interface RedisWithTokenBucket extends Redis {
  acquireRelayFlowToken?: (
    key: string,
    ratePerSec: number,
    capacity: number,
    requestedTokens: number,
    nowMs: number,
  ) => Promise<[number, number, number]>;
}

function loadTokenBucketLua(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(here, 'tokenBucket.lua'),
    path.resolve(here, '../../src/resilience/tokenBucket.lua'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate, 'utf8');
    }
  }
  throw new Error('Could not locate tokenBucket.lua script');
}

/**
 * Creates a distributed Redis Lua Token-Bucket Rate Limiter keyed per host/workflow.
 */
export function createTokenBucketRateLimiter(redis: Redis): TokenBucketRateLimiter {
  const typedRedis = redis as RedisWithTokenBucket;
  if (typeof typedRedis.acquireRelayFlowToken !== 'function') {
    const luaSource = loadTokenBucketLua();
    redis.defineCommand('acquireRelayFlowToken', {
      numberOfKeys: 1,
      lua: luaSource,
    });
  }

  return {
    async consume(scopeKey, ratePerSec, options = {}) {
      const safeRate = Math.max(1, ratePerSec);
      // Allow burst size matching 1s capacity unless overridden (minimum 1 token)
      const capacity = Math.max(1, Math.floor(options.capacity ?? safeRate));
      const requested = Math.max(1, Math.floor(options.tokens ?? 1));
      const nowMs = options.nowMs ?? 0;
      const key = `rf:ratelimit:${scopeKey}`;

      const raw = await typedRedis.acquireRelayFlowToken!(
        key,
        safeRate,
        capacity,
        requested,
        nowMs,
      );

      const allowed = Number(raw[0]) === 1;
      const remainingTokens = Number(raw[1]) / 1000;
      const retryAfterMs = Number(raw[2]);

      return {
        allowed,
        remainingTokens,
        retryAfterMs,
      };
    },
  };
}
