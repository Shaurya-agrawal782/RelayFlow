import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ApiEnv } from '@relayflow/shared';
import { AuthRejectionError, resolveAuthContext } from '../plugins/auth.js';
import type { TelemetryHub } from '../telemetry/pubsub.js';

async function authorizeWsUpgrade(request: FastifyRequest, env: ApiEnv): Promise<{ status: number; code: string; message: string } | null> {
  try {
    const ctx = await resolveAuthContext(request, env, {
      allowGuestDemo: true,
      allowQueryToken: true,
    });
    if (!ctx.scopes.includes('runs:read')) {
      return {
        status: 403,
        code: 'FORBIDDEN',
        message: 'Insufficient permissions: missing required scope "runs:read" for telemetry stream.',
      };
    }
    return null;
  } catch (err) {
    if (err instanceof AuthRejectionError) {
      return { status: err.statusCode, code: err.code, message: err.message };
    }
    throw err;
  }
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
        const rejection = await authorizeWsUpgrade(request, options.env);
        if (rejection) {
          return reply.status(rejection.status).send({
            error: rejection.code,
            message: rejection.message,
          });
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
        const rejection = await authorizeWsUpgrade(request, options.env);
        if (rejection) {
          return reply.status(rejection.status).send({
            error: rejection.code,
            message: rejection.message,
          });
        }
      },
    },
    (socket, request) => {
      options.telemetryHub.addRunClient(request.params.runId, socket);
    },
  );
}
