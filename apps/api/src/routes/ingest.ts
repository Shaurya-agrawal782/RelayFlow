import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Prisma, prisma } from '@relayflow/db';
import { getEntryNodeIds, ingestEventSchema } from '@relayflow/shared';
import type { AuthPreHandler } from '../plugins/auth.js';
import type { QueueRuntime } from '../queue/producer.js';

const IDEMPOTENCY_TTL_SEC = 86_400;

export async function registerIngestRoutes(
  app: FastifyInstance,
  options: {
    queueRuntime: QueueRuntime;
    authPreHandler: AuthPreHandler;
  },
): Promise<void> {
  app.post<{ Params: { slug: string } }>(
    '/v1/ingest/:slug',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      const { slug } = request.params;
      const rawBody = request.body as Record<string, unknown> | undefined;
      const normalized =
        rawBody && typeof rawBody === 'object' && 'payload' in rawBody
          ? ingestEventSchema.parse(rawBody)
          : ingestEventSchema.parse({ payload: rawBody ?? {} });

      const headerKey = request.headers['idempotency-key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim().length > 0
          ? headerKey.trim()
          : `auto_${crypto.randomUUID()}`;

      const workflow = await prisma.workflow.findUnique({
        where: { slug },
        include: { nodes: true, edges: true },
      });

      if (!workflow) {
        return reply.status(404).send({
          error: 'WORKFLOW_NOT_FOUND',
          message: `Workflow "${slug}" does not exist.`,
        });
      }

      if (!workflow.isActive) {
        return reply.status(409).send({
          error: 'WORKFLOW_PAUSED',
          message: `Workflow "${slug}" is currently paused.`,
        });
      }

      const redisCacheKey = `rf:idem:res:${workflow.id}:${idempotencyKey}`;

      // Fast-path idempotency check in Redis
      const cachedRunId = await options.queueRuntime.redis.get(redisCacheKey);
      if (cachedRunId) {
        const existingRun = await prisma.workflowRun.findUnique({
          where: { id: cachedRunId },
        });
        if (existingRun) {
          return reply.status(202).send({
            accepted: true,
            deduplicated: true,
            runId: existingRun.id,
            workflowId: workflow.id,
            workflowSlug: workflow.slug,
            idempotencyKey,
            status: existingRun.status,
          });
        }
      }

      // Durable Postgres creation with atomic unique constraint protection against concurrent races
      let run: { id: string; status: string };
      let deduplicated = false;

      try {
        run = await prisma.workflowRun.create({
          data: {
            workflowId: workflow.id,
            workflowVersion: workflow.version,
            idempotencyKey,
            payloadJson: normalized.payload as Prisma.InputJsonValue,
            status: 'PENDING',
            stepsTotal: workflow.nodes.length,
            stepsCompleted: 0,
          },
          select: { id: true, status: true },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          const existing = await prisma.workflowRun.findUnique({
            where: {
              workflowId_idempotencyKey: {
                workflowId: workflow.id,
                idempotencyKey,
              },
            },
            select: { id: true, status: true },
          });
          if (!existing) throw err;
          run = existing;
          deduplicated = true;
        } else {
          throw err;
        }
      }

      await options.queueRuntime.redis.set(
        redisCacheKey,
        run.id,
        'EX',
        IDEMPOTENCY_TTL_SEC,
      );

      if (!deduplicated) {
        const entryNodeKeys = getEntryNodeIds(
          workflow.nodes.map((n) => ({ id: n.nodeKey, type: n.type })),
          workflow.edges.map((e) => ({ source: e.sourceNodeKey, target: e.targetNodeKey })),
        );

        await Promise.all(
          entryNodeKeys.map((nodeKey) =>
            options.queueRuntime.enqueueStep(
              {
                runId: run.id,
                workflowId: workflow.id,
                workflowSlug: workflow.slug,
                nodeKey,
                attemptNo: 1,
                inputPayload: normalized.payload,
                rootPayload: normalized.payload,
              },
              { jobId: `step_${run.id}_${nodeKey}_1` },
            ),
          ),
        );
      }

      return reply.status(202).send({
        accepted: true,
        deduplicated,
        runId: run.id,
        workflowId: workflow.id,
        workflowSlug: workflow.slug,
        idempotencyKey,
        status: run.status,
      });
    },
  );
}
