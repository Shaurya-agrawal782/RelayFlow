import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { type Prisma, prisma } from '@relayflow/db';
import { chaosBurstSchema, type ApiEnv } from '@relayflow/shared';
import type { AuthPreHandler } from '../plugins/auth.js';
import type { QueueRuntime } from '../queue/producer.js';

const CHAOS_SLUG = 'chaos.sandbox';

export async function registerSimulatorRoutes(
  app: FastifyInstance,
  options: {
    env: ApiEnv;
    queueRuntime: QueueRuntime;
    authPreHandler: AuthPreHandler;
  },
): Promise<void> {
  app.post(
    '/v1/simulator/burst',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      if (!options.env.DEMO_MODE) {
        return reply.status(403).send({
          error: 'DEMO_MODE_DISABLED',
          message: 'Chaos Simulator is restricted to Sandbox/Demo Mode.',
        });
      }

      const input = chaosBurstSchema.parse(request.body ?? {});
      if (input.burstSize > options.env.CHAOS_MAX_BURST) {
        return reply.status(400).send({
          error: 'BURST_LIMIT_EXCEEDED',
          message: `Requested burstSize (${input.burstSize}) exceeds CHAOS_MAX_BURST (${options.env.CHAOS_MAX_BURST}).`,
        });
      }

      const mockUrl = `${options.env.PUBLIC_API_URL}/v1/mock-sink/chaos?failRatePct=${input.failureRatePct}&latencyMs=${input.targetLatencyMs}`;
      const mockConfig = {
        url: mockUrl,
        method: 'POST',
        timeoutMs: Math.min(30_000, Math.max(2500, input.targetLatencyMs + 1500)),
        contentType: 'application/json',
        rateLimitRps: input.rateLimitRps,
        maxRetries: 2,
        backoffBaseMs: 120,
        signHmac: true,
      };

      let workflow = await prisma.workflow.findUnique({
        where: { slug: CHAOS_SLUG },
        include: { nodes: true, edges: true },
      });

      if (!workflow) {
        workflow = await prisma.workflow.create({
          data: {
            slug: CHAOS_SLUG,
            name: 'Chaos Stress Pipeline',
            description:
              'Dedicated sandbox pipeline for high-concurrency burst and circuit-breaker testing.',
            version: 1,
            isActive: true,
            rateLimitRps: input.rateLimitRps,
            nodes: {
              create: [
                {
                  nodeKey: 'ch_01',
                  type: 'TRIGGER',
                  label: 'Chaos Burst Trigger',
                  positionX: 220,
                  positionY: 80,
                  configJson: { path: 'POST /v1/simulator/burst' },
                },
                {
                  nodeKey: 'ch_02',
                  type: 'HTTP',
                  label: 'Mock Sink Target',
                  positionX: 220,
                  positionY: 230,
                  configJson: mockConfig,
                },
              ],
            },
            edges: {
              create: [{ edgeKey: 'ce1', sourceNodeKey: 'ch_01', targetNodeKey: 'ch_02' }],
            },
          },
          include: { nodes: true, edges: true },
        });
      } else {
        await prisma.$transaction([
          prisma.workflow.update({
            where: { id: workflow.id },
            data: { isActive: true, rateLimitRps: input.rateLimitRps },
          }),
          prisma.workflowNode.updateMany({
            where: { workflowId: workflow.id, nodeKey: 'ch_02' },
            data: { configJson: mockConfig as Prisma.InputJsonValue },
          }),
        ]);
      }

      const entryNode =
        workflow.nodes.find((n) => n.type === 'TRIGGER') ?? workflow.nodes[0]!;
      const burstId = `burst_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
      const sandboxTargetHost = new URL(options.env.PUBLIC_API_URL).host;

      const runInputs = Array.from({ length: input.burstSize }, (_, idx) => {
        const payload = {
          event: 'chaos.burst.event',
          burstId,
          burstIndex: idx + 1,
          requestedHost: input.targetHost ?? sandboxTargetHost,
          sandboxHost: sandboxTargetHost,
          failureRatePct: input.failureRatePct,
          targetLatencyMs: input.targetLatencyMs,
          _burstId: burstId,
        };
        return {
          workflowId: workflow.id,
          workflowVersion: workflow.version,
          idempotencyKey: `chaos_${burstId}_${idx + 1}`,
          payloadJson: payload as Prisma.InputJsonValue,
          status: 'PENDING' as const,
          stepsTotal: workflow.nodes.length,
          stepsCompleted: 0,
          _rawPayload: payload,
        };
      });

      const createdRuns = await prisma.workflowRun.createManyAndReturn({
        data: runInputs.map(({ _rawPayload: _omit, ...row }) => row),
        select: { id: true, idempotencyKey: true },
      });

      await options.queueRuntime.stepsQueue.addBulk(
        createdRuns.map((run, idx) => ({
          name: 'execute-step',
          data: {
            runId: run.id,
            workflowId: workflow.id,
            workflowSlug: workflow.slug,
            nodeKey: entryNode.nodeKey,
            attemptNo: 1,
            inputPayload: runInputs[idx]!._rawPayload,
            rootPayload: runInputs[idx]!._rawPayload,
          },
          opts: {
            jobId: `step_${run.id}_${entryNode.nodeKey}_1`,
          },
        })),
      );

      return reply.status(202).send({
        accepted: true,
        burstId,
        queuedCount: createdRuns.length,
        workflowId: workflow.id,
        workflowSlug: workflow.slug,
        targetHost: sandboxTargetHost,
        runIds: createdRuns.map((r) => r.id),
      });
    },
  );
}
