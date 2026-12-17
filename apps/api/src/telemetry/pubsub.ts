import { Redis } from 'ioredis';
import type { WebSocket } from '@fastify/websocket';
import { TELEMETRY_CHANNELS } from '@relayflow/shared';

const RUN_CHANNEL_PREFIX = 'relayflow:telemetry:run:';
const HEARTBEAT_INTERVAL_MS = 25_000;

export interface TelemetryHub {
  waitUntilReady: () => Promise<void>;
  addLiveClient: (socket: WebSocket) => void;
  addRunClient: (runId: string, socket: WebSocket) => void;
  getClientCounts: () => { live: number; runSubscriptions: number };
  close: () => Promise<void>;
}

function safeSend(socket: WebSocket, payload: string): boolean {
  if (socket.readyState !== 1) return false;
  try {
    socket.send(payload);
    return true;
  } catch {
    return false;
  }
}

/**
 * Maintains one dedicated Redis Pub/Sub subscriber connection and fans out live telemetry
 * messages to connected WebSocket clients with heartbeat and cleanup.
 */
export function createTelemetryHub(redisUrl: string): TelemetryHub {
  const subscriberRedis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const liveClients = new Set<WebSocket>();
  const runClients = new Map<string, Set<WebSocket>>();

  let readyPromise: Promise<void> | null = null;

  function broadcastToSet(clients: Set<WebSocket> | undefined, payload: string): void {
    if (!clients || clients.size === 0) return;
    for (const ws of clients) {
      if (!safeSend(ws, payload)) {
        clients.delete(ws);
      }
    }
  }

  subscriberRedis.on('message', (channel, message) => {
    if (channel === TELEMETRY_CHANNELS.LIVE_EVENTS) {
      broadcastToSet(liveClients, message);
    }
  });

  subscriberRedis.on('pmessage', (_pattern, channel, message) => {
    if (!channel.startsWith(RUN_CHANNEL_PREFIX)) return;
    const runId = channel.slice(RUN_CHANNEL_PREFIX.length);
    broadcastToSet(runClients.get(runId), message);
  });

  const heartbeatTimer = setInterval(() => {
    const frame = JSON.stringify({
      type: 'PING',
      timestamp: new Date().toISOString(),
    });
    broadcastToSet(liveClients, frame);
    for (const [runId, clients] of runClients.entries()) {
      broadcastToSet(clients, frame);
      if (clients.size === 0) {
        runClients.delete(runId);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  if (typeof heartbeatTimer.unref === 'function') {
    heartbeatTimer.unref();
  }

  return {
    async waitUntilReady() {
      if (!readyPromise) {
        readyPromise = Promise.all([
          subscriberRedis.subscribe(TELEMETRY_CHANNELS.LIVE_EVENTS),
          subscriberRedis.psubscribe(`${RUN_CHANNEL_PREFIX}*`),
        ]).then(() => undefined);
      }
      await readyPromise;
    },

    addLiveClient(socket) {
      liveClients.add(socket);
      safeSend(
        socket,
        JSON.stringify({
          type: 'CONNECTED',
          channel: 'live',
          timestamp: new Date().toISOString(),
        }),
      );

      const cleanup = () => {
        liveClients.delete(socket);
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    },

    addRunClient(runId, socket) {
      let bucket = runClients.get(runId);
      if (!bucket) {
        bucket = new Set<WebSocket>();
        runClients.set(runId, bucket);
      }
      bucket.add(socket);

      safeSend(
        socket,
        JSON.stringify({
          type: 'CONNECTED',
          channel: 'run',
          runId,
          timestamp: new Date().toISOString(),
        }),
      );

      const cleanup = () => {
        const set = runClients.get(runId);
        if (!set) return;
        set.delete(socket);
        if (set.size === 0) {
          runClients.delete(runId);
        }
      };
      socket.on('close', cleanup);
      socket.on('error', cleanup);
    },

    getClientCounts() {
      let runSubscriptions = 0;
      for (const clients of runClients.values()) {
        runSubscriptions += clients.size;
      }
      return {
        live: liveClients.size,
        runSubscriptions,
      };
    },

    async close() {
      clearInterval(heartbeatTimer);
      for (const ws of liveClients) {
        try {
          ws.terminate();
        } catch {
          // ignore terminate error on shutdown
        }
      }
      liveClients.clear();

      for (const clients of runClients.values()) {
        for (const ws of clients) {
          try {
            ws.terminate();
          } catch {
            // ignore terminate error on shutdown
          }
        }
      }
      runClients.clear();

      try {
        await Promise.race([
          subscriberRedis.quit(),
          new Promise<void>((resolve) => setTimeout(resolve, 250)),
        ]);
      } catch {
        // ignore if already closed
      } finally {
        subscriberRedis.disconnect();
      }
    },
  };
}
