import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { TELEMETRY_CHANNELS, type TraceEvent } from '@relayflow/shared';

export interface TelemetryPublisher {
  publish: (event: TraceEvent) => Promise<void>;
}

/**
 * Publishes structured execution telemetry events to global live stream and per-run Redis Pub/Sub channels.
 */
export function createTelemetryPublisher(redis: Redis, logger: Logger): TelemetryPublisher {
  return {
    async publish(event) {
      try {
        const serialized = JSON.stringify(event);
        await Promise.all([
          redis.publish(TELEMETRY_CHANNELS.LIVE_EVENTS, serialized),
          redis.publish(TELEMETRY_CHANNELS.runChannel(event.runId), serialized),
        ]);
      } catch (err) {
        logger.warn(
          {
            runId: event.runId,
            eventType: event.eventType,
            err: err instanceof Error ? err.message : String(err),
          },
          'Non-fatal failure publishing trace telemetry event',
        );
      }
    },
  };
}
