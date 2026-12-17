import type { FastifyInstance } from 'fastify';
import type { ApiEnv } from '@relayflow/shared';
import { SIGNATURE_HEADER_NAME, verifyWebhookSignature } from '@relayflow/shared/security';

export interface MockSinkDelivery {
  id: string;
  scenario: string;
  status: number;
  signatureVerified: boolean;
  receivedAt: string;
  body: unknown;
}

const MAX_RECENT_DELIVERIES = 100;

export async function registerMockSinkRoutes(
  app: FastifyInstance,
  options: { env: ApiEnv },
): Promise<void> {
  const recentDeliveries: MockSinkDelivery[] = [];

  app.get('/v1/mock-sink/deliveries', async () => {
    return { count: recentDeliveries.length, deliveries: recentDeliveries };
  });

  app.post<{
    Params: { scenario: string };
    Querystring: { latencyMs?: string; failRatePct?: string; verifySig?: string };
  }>('/v1/mock-sink/:scenario', async (request, reply) => {
    const { scenario } = request.params;
    const latencyMs = Math.min(
      5000,
      Math.max(0, Number(request.query.latencyMs ?? request.headers['x-mock-latency-ms'] ?? 0)),
    );

    if (latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, latencyMs));
    }

    const rawBody = JSON.stringify(request.body ?? {});
    const sigHeader = request.headers[SIGNATURE_HEADER_NAME];
    let signatureVerified = false;
    if (typeof sigHeader === 'string') {
      const check = verifyWebhookSignature({
        secret: options.env.HMAC_MASTER_SECRET,
        signatureHeader: sigHeader,
        rawBody,
      });
      signatureVerified = check.valid;
      if (request.query.verifySig === 'true' && !signatureVerified) {
        return reply.status(401).send({
          error: 'INVALID_SIGNATURE',
          reason: check.reason,
        });
      }
    }

    let defaultFailPct = 0;
    if (scenario === 'flaky') defaultFailPct = 50;
    if (scenario === 'fail') defaultFailPct = 100;
    if (scenario === 'rate-limited') {
      return reply.status(429).send({
        error: 'TOO_MANY_REQUESTS',
        scenario,
        retryAfterSec: 2,
      });
    }

    const failRatePct = Math.min(
      100,
      Math.max(
        0,
        Number(request.query.failRatePct ?? request.headers['x-mock-fail-rate'] ?? defaultFailPct),
      ),
    );

    const failed = failRatePct > 0 && Math.random() * 100 < failRatePct;
    const status = failed ? 503 : 200;

    recentDeliveries.unshift({
      id: `ms_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
      scenario,
      status,
      signatureVerified,
      receivedAt: new Date().toISOString(),
      body: request.body,
    });
    if (recentDeliveries.length > MAX_RECENT_DELIVERIES) {
      recentDeliveries.length = MAX_RECENT_DELIVERIES;
    }

    if (failed) {
      return reply.status(503).send({
        error: 'SERVICE_UNAVAILABLE',
        scenario,
        simulated: true,
      });
    }

    return reply.status(200).send({
      ok: true,
      scenario,
      signatureVerified,
      receivedAt: new Date().toISOString(),
    });
  });
}
