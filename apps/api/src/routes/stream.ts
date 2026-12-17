import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ApiEnv } from '@relayflow/shared';
import type { TelemetryHub } from '../telemetry/pubsub.js';

function isAuthorizedWsRequest(request: FastifyRequest, env: ApiEnv): boolean {
  const query = (request.query ?? {}) as Record<string, unknown>;
  const headerKey = request.headers['x-api-key'];
  const token =
    typeof headerKey === 'string' && headerKey.trim().length > 0
      ? headerKey.trim()
      : typeof query.token === 'string' && query.token.trim().length > 0
        ? query.token.trim()
        : undefined;

  if (token) {
    const a = Buffer.from(token, 'utf8');
    const b = Buffer.from(env.RELAYFLOW_API_KEY, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  return env.DEMO_MODE;
}

/**
 * Registers Fastify WebSocket telemetry streaming endpoints.
 */
export async function registerStreamRoutes(
  app: FastifyInstance,
  options: {
    env: ApiEnv;
    telemetryHub: TelemetryHub;
  },
): Promise<void> {
  app.get(
    '/v1/stream/live',
    {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!isAuthorizedWsRequest(request, options.env)) {
          return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Invalid WebSocket token' });
        }
      },
    },
    (socket) => {
      options.telemetryHub.addLiveClient(socket);
    },
  );

  app.get<{ Params: { runId: string } }>(
    '/v1/stream/runs/:runId',
    {
      websocket: true,
      preValidation: async (request, reply) => {
        if (!isAuthorizedWsRequest(request, options.env)) {
          return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Invalid WebSocket token' });
        }
      },
    },
    (socket, request) => {
      options.telemetryHub.addRunClient(request.params.runId, socket);
    },
  );
}
