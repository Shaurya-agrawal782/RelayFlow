import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { Prisma, prisma } from '@relayflow/db';
import { parseApiEnv, type ApiEnv } from '@relayflow/shared';
import { SsrfBlockedError } from '@relayflow/shared/security';
import { ZodError } from 'zod';
import { createAuthGuards } from './plugins/auth.js';
import { createQueueRuntime, type QueueRuntime } from './queue/producer.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerDlqRoutes } from './routes/dlq.js';
import { registerIngestRoutes } from './routes/ingest.js';
import { registerMetricsRoutes } from './routes/metrics.js';
import { registerMockSinkRoutes } from './routes/mock-sink.js';
import { registerRunRoutes } from './routes/runs.js';
import { registerSimulatorRoutes } from './routes/simulator.js';
import { registerStreamRoutes } from './routes/stream.js';
import { registerTokenRoutes } from './routes/tokens.js';
import { registerWorkflowRoutes } from './routes/workflows.js';
import { createTelemetryHub, type TelemetryHub } from './telemetry/pubsub.js';

export interface BuildAppOptions {
  env?: ApiEnv;
  logger?: boolean;
  queueName?: string;
}

export interface RelayFlowApiServer {
  app: FastifyInstance;
  env: ApiEnv;
  queueRuntime: QueueRuntime;
  telemetryHub: TelemetryHub;
  close: () => Promise<void>;
}

export async function buildApiServer(
  options: BuildAppOptions = {},
): Promise<RelayFlowApiServer> {
  const env = options.env ?? parseApiEnv(process.env);
  const app = Fastify({
    logger:
      options.logger === false
        ? false
        : {
            level: env.NODE_ENV === 'production' ? 'info' : 'debug',
            redact: [
              'req.headers["x-api-key"]',
              'req.headers.authorization',
              'req.headers["x-relayflow-sig"]',
              'req.headers.cookie',
            ],
          },
    bodyLimit: 1_048_576, // 1 MiB safety limit
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  await app.register(websocket, {
    options: { maxPayload: 16_384 },
  });

  const queueRuntime = createQueueRuntime(env.REDIS_URL, options.queueName);
  const telemetryHub = createTelemetryHub(env.REDIS_URL);
  await telemetryHub.waitUntilReady();
  const authGuards = createAuthGuards(env);

  app.setErrorHandler((err, _request, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: 'VALIDATION_ERROR',
        message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
        issues: err.issues,
      });
    }
    if (err instanceof SsrfBlockedError) {
      return reply.status(422).send({
        error: 'SSRF_BLOCKED',
        message: err.message,
      });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') {
        return reply.status(409).send({
          error: 'CONFLICT',
          message: 'A resource with that unique identifier already exists.',
        });
      }
      if (err.code === 'P2025') {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: 'Requested record was not found.',
        });
      }
    }

    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const errMessage = err instanceof Error ? err.message : 'Request failed.';
    return reply.status(statusCode).send({
      error: statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST',
      message: statusCode >= 500 ? 'Unexpected internal server error.' : errMessage,
    });
  });

  app.get('/health', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const pong = await queueRuntime.redis.ping();
      const queue = await queueRuntime.getQueueStats();
      return {
        status: 'ok',
        postgres: 'up',
        redis: pong === 'PONG' ? 'up' : pong,
        queue,
      };
    } catch (error) {
      return reply.status(503).send({
        status: 'degraded',
        message: error instanceof Error ? error.message : 'Health check failed',
      });
    }
  });

  const requireRead = authGuards.requireScope('runs:read');

  await registerAuthRoutes(app, { env });
  await registerTokenRoutes(app, {
    requireTokenManager: authGuards.requireScope('tokens:manage', { allowGuestDemo: false }),
  });
  await registerWorkflowRoutes(app, {
    env,
    authPreHandler: authGuards.requireScope('workflows:write'),
    readPreHandler: requireRead,
  });
  await registerIngestRoutes(app, {
    queueRuntime,
    authPreHandler: authGuards.requireScope('ingest:write'),
  });
  await registerDlqRoutes(app, {
    queueRuntime,
    authPreHandler: authGuards.requireScope('dlq:replay'),
  });
  await registerRunRoutes(app, { queueRuntime, authPreHandler: requireRead });
  await registerMetricsRoutes(app, { queueRuntime });
  await registerSimulatorRoutes(app, {
    env,
    queueRuntime,
    authPreHandler: authGuards.requireScope('ingest:write'),
  });
  await registerStreamRoutes(app, { env, telemetryHub });
  await registerMockSinkRoutes(app, { env });

  return {
    app,
    env,
    queueRuntime,
    telemetryHub,
    async close() {
      await telemetryHub.close();
      await app.close();
      await queueRuntime.close();
    },
  };
}
