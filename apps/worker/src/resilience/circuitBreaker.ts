import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import { prisma, type CircuitState } from '@relayflow/db';

export interface CircuitBreakerOptions {
  /** Sliding failure evaluation window in milliseconds (default 60s). */
  windowMs?: number;
  /** Minimum failures inside window before tripping CLOSED -> OPEN (default 5). */
  failureCountThreshold?: number;
  /** Minimum failure rate percentage inside window before tripping (default 50%). */
  failureRateThresholdPct?: number;
  /** Cooldown duration in OPEN state before probing HALF_OPEN (default 15s). */
  cooldownMs?: number;
  /** Lease TTL for single HALF_OPEN probe lock (default 15s). */
  probeLockTtlMs?: number;
  /** Enable/override PostgreSQL endpoint_health persistence (default uses Prisma). */
  syncEndpointHealth?: (snapshot: EndpointHealthSnapshot) => Promise<void>;
  /** Injectable clock for deterministic testing. */
  now?: () => number;
}

export interface EndpointHealthSnapshot {
  targetHost: string;
  circuitState: CircuitState;
  failureCount: number;
  successCount: number;
  failRatePct: number;
  openedUntil: Date | null;
}

export interface CircuitPermission {
  allowed: boolean;
  state: CircuitState;
  isProbe: boolean;
  retryAfterMs: number;
}

export interface CircuitBreaker {
  acquirePermission: (targetHost: string) => Promise<CircuitPermission>;
  recordSuccess: (targetHost: string) => Promise<CircuitState>;
  recordFailure: (targetHost: string) => Promise<CircuitState>;
  getSnapshot: (targetHost: string) => Promise<EndpointHealthSnapshot>;
}

interface StoredCircuitState {
  state: CircuitState;
  openedUntilMs: number | null;
  failureCount: number;
  successCount: number;
  failRatePct: number;
}

const STATE_TTL_SEC = 86_400;

async function defaultSyncEndpointHealth(snapshot: EndpointHealthSnapshot): Promise<void> {
  await prisma.endpointHealth.upsert({
    where: { targetHost: snapshot.targetHost },
    update: {
      circuitState: snapshot.circuitState,
      failureCount: snapshot.failureCount,
      successCount: snapshot.successCount,
      failRatePct: snapshot.failRatePct,
      openedUntil: snapshot.openedUntil,
    },
    create: {
      targetHost: snapshot.targetHost,
      circuitState: snapshot.circuitState,
      failureCount: snapshot.failureCount,
      successCount: snapshot.successCount,
      failRatePct: snapshot.failRatePct,
      openedUntil: snapshot.openedUntil,
    },
  });
}

function stateKey(host: string): string {
  return `rf:cb:${host}:state`;
}

function eventsKey(host: string): string {
  return `rf:cb:${host}:events`;
}

function probeKey(host: string): string {
  return `rf:cb:${host}:probe`;
}

function parseState(raw: string | null): StoredCircuitState {
  if (!raw) {
    return {
      state: 'CLOSED',
      openedUntilMs: null,
      failureCount: 0,
      successCount: 0,
      failRatePct: 0,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCircuitState>;
    return {
      state:
        parsed.state === 'OPEN' || parsed.state === 'HALF_OPEN' || parsed.state === 'CLOSED'
          ? parsed.state
          : 'CLOSED',
      openedUntilMs: typeof parsed.openedUntilMs === 'number' ? parsed.openedUntilMs : null,
      failureCount: typeof parsed.failureCount === 'number' ? parsed.failureCount : 0,
      successCount: typeof parsed.successCount === 'number' ? parsed.successCount : 0,
      failRatePct: typeof parsed.failRatePct === 'number' ? parsed.failRatePct : 0,
    };
  } catch {
    return {
      state: 'CLOSED',
      openedUntilMs: null,
      failureCount: 0,
      successCount: 0,
      failRatePct: 0,
    };
  }
}

/**
 * Distributed per-host Circuit Breaker backed by Redis sliding window + PostgreSQL endpoint_health sync.
 */
export function createCircuitBreaker(
  redis: Redis,
  options: CircuitBreakerOptions = {},
): CircuitBreaker {
  const windowMs = options.windowMs ?? 60_000;
  const failureCountThreshold = options.failureCountThreshold ?? 5;
  const failureRateThresholdPct = options.failureRateThresholdPct ?? 50;
  const cooldownMs = options.cooldownMs ?? 15_000;
  const probeLockTtlMs = options.probeLockTtlMs ?? 15_000;
  const syncEndpointHealth = options.syncEndpointHealth ?? defaultSyncEndpointHealth;
  const now = options.now ?? (() => Date.now());

  async function saveState(targetHost: string, next: StoredCircuitState): Promise<void> {
    await redis.set(stateKey(targetHost), JSON.stringify(next), 'EX', STATE_TTL_SEC);
    await syncEndpointHealth({
      targetHost,
      circuitState: next.state,
      failureCount: next.failureCount,
      successCount: next.successCount,
      failRatePct: next.failRatePct,
      openedUntil: next.openedUntilMs ? new Date(next.openedUntilMs) : null,
    });
  }

  async function appendOutcomeAndCount(
    targetHost: string,
    ok: boolean,
    nowMs: number,
  ): Promise<{ failureCount: number; successCount: number; failRatePct: number }> {
    const member = `${nowMs}:${ok ? '1' : '0'}:${crypto.randomUUID()}`;
    const cutoff = nowMs - windowMs;
    const key = eventsKey(targetHost);

    const results = await redis
      .multi()
      .zadd(key, nowMs, member)
      .zremrangebyscore(key, '-inf', cutoff)
      .zrange(key, 0, -1)
      .pexpire(key, Math.max(windowMs * 2, 120_000))
      .exec();

    const members = (results?.[2]?.[1] as string[] | undefined) ?? [];
    let failureCount = 0;
    let successCount = 0;
    for (const entry of members) {
      const flag = entry.split(':')[1];
      if (flag === '0') failureCount += 1;
      else if (flag === '1') successCount += 1;
    }

    const total = failureCount + successCount;
    const failRatePct = total > 0 ? Number(((failureCount / total) * 100).toFixed(2)) : 0;
    return { failureCount, successCount, failRatePct };
  }

  return {
    async acquirePermission(targetHost) {
      const nowMs = now();
      const current = parseState(await redis.get(stateKey(targetHost)));

      if (current.state === 'CLOSED') {
        return { allowed: true, state: 'CLOSED', isProbe: false, retryAfterMs: 0 };
      }

      if (current.state === 'OPEN') {
        const openedUntil = current.openedUntilMs ?? 0;
        if (nowMs < openedUntil) {
          return {
            allowed: false,
            state: 'OPEN',
            isProbe: false,
            retryAfterMs: Math.max(200, openedUntil - nowMs),
          };
        }
      }

      // Cooldown expired (or already HALF_OPEN): allow exactly one concurrent probe via NX lock
      const probeAcquired = await redis.set(
        probeKey(targetHost),
        '1',
        'PX',
        probeLockTtlMs,
        'NX',
      );
      if (probeAcquired === 'OK') {
        if (current.state !== 'HALF_OPEN') {
          await saveState(targetHost, {
            ...current,
            state: 'HALF_OPEN',
            openedUntilMs: null,
          });
        }
        return { allowed: true, state: 'HALF_OPEN', isProbe: true, retryAfterMs: 0 };
      }

      return {
        allowed: false,
        state: current.state,
        isProbe: false,
        retryAfterMs: 500,
      };
    },

    async recordSuccess(targetHost) {
      const nowMs = now();
      const current = parseState(await redis.get(stateKey(targetHost)));
      await redis.del(probeKey(targetHost));

      if (current.state === 'HALF_OPEN' || current.state === 'OPEN') {
        // Probe succeeded -> clear old sliding failure window and reset cleanly to CLOSED
        await redis.del(eventsKey(targetHost));
        await appendOutcomeAndCount(targetHost, true, nowMs);
        await saveState(targetHost, {
          state: 'CLOSED',
          openedUntilMs: null,
          failureCount: 0,
          successCount: current.successCount + 1,
          failRatePct: 0,
        });
        return 'CLOSED';
      }

      const counts = await appendOutcomeAndCount(targetHost, true, nowMs);
      await saveState(targetHost, {
        state: 'CLOSED',
        openedUntilMs: null,
        failureCount: counts.failureCount,
        successCount: counts.successCount,
        failRatePct: counts.failRatePct,
      });
      return 'CLOSED';
    },

    async recordFailure(targetHost) {
      const nowMs = now();
      const current = parseState(await redis.get(stateKey(targetHost)));
      await redis.del(probeKey(targetHost));

      const counts = await appendOutcomeAndCount(targetHost, false, nowMs);

      if (
        current.state === 'HALF_OPEN' ||
        (counts.failureCount >= failureCountThreshold &&
          counts.failRatePct >= failureRateThresholdPct)
      ) {
        const openedUntilMs = nowMs + cooldownMs;
        await saveState(targetHost, {
          state: 'OPEN',
          openedUntilMs,
          failureCount: counts.failureCount,
          successCount: counts.successCount,
          failRatePct: counts.failRatePct,
        });
        return 'OPEN';
      }

      const nextState: CircuitState = current.state === 'OPEN' ? 'OPEN' : 'CLOSED';
      await saveState(targetHost, {
        state: nextState,
        openedUntilMs: nextState === 'OPEN' ? current.openedUntilMs : null,
        failureCount: counts.failureCount,
        successCount: counts.successCount,
        failRatePct: counts.failRatePct,
      });
      return nextState;
    },

    async getSnapshot(targetHost) {
      const current = parseState(await redis.get(stateKey(targetHost)));
      return {
        targetHost,
        circuitState: current.state,
        failureCount: current.failureCount,
        successCount: current.successCount,
        failRatePct: current.failRatePct,
        openedUntil: current.openedUntilMs ? new Date(current.openedUntilMs) : null,
      };
    },
  };
}
